import { Alert, Platform } from 'react-native';

export interface DialogRequest {
  kind: 'confirm' | 'notice';
  title: string;
  message?: string;
  confirmLabel: string;
  destructive: boolean;
  resolve: (ok: boolean) => void;
}

// On web the app renders its own dialog (src/ui/DialogHost.tsx): browser alert/confirm can be blocked.
let presenter: ((r: DialogRequest) => void) | null = null;
export function setDialogPresenter(p: ((r: DialogRequest) => void) | null) {
  presenter = p;
  return () => {
    if (presenter === p) presenter = null;
  };
}

function webDialog(r: Omit<DialogRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => {
    if (presenter) return presenter({ ...r, resolve });
    try {
      if (r.kind === 'confirm') return resolve(window.confirm(`${r.title}\n\n${r.message ?? ''}`));
      window.alert(r.message ? `${r.title}\n\n${r.message}` : r.title);
    } catch {
      /* dialogs unavailable */
    }
    resolve(r.kind === 'notice');
  });
}

/** Cross-platform confirm dialog (Alert on native, in-app dialog on web). */
export function confirm(title: string, message: string, confirmLabel = 'OK', destructive = false): Promise<boolean> {
  if (Platform.OS === 'web') return webDialog({ kind: 'confirm', title, message, confirmLabel, destructive });
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

export function notify(title: string, message?: string) {
  if (Platform.OS === 'web') void webDialog({ kind: 'notice', title, message, confirmLabel: 'OK', destructive: false });
  else Alert.alert(title, message);
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
