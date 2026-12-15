import { useEffect, useState } from 'react';
import { Modal, Pressable } from 'react-native';
import { setDialogPresenter, type DialogRequest } from '@/lib/confirm';
import { radius, space } from '@/theme/tokens';
import { useTheme } from '@/theme/ThemeContext';
import { Button, Row, Text } from './primitives';

/** In-app confirm/notice dialog for web, where browser dialogs may be blocked (e.g. inside an embedded frame). */
export function DialogHost() {
  const t = useTheme();
  const [req, setReq] = useState<DialogRequest | null>(null);
  useEffect(() => setDialogPresenter((r) => setReq(r)), []);
  if (!req) return null;
  const close = (ok: boolean) => {
    setReq(null);
    req.resolve(ok);
  };
  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => close(false)}>
      <Pressable accessibilityLabel="Close dialog" onPress={() => close(false)} style={{ flex: 1, backgroundColor: 'rgba(5,10,30,0.55)', alignItems: 'center', justifyContent: 'center', padding: space.lg }}>
        <Pressable accessibilityRole="alert" onPress={() => {}} style={{ width: '100%', maxWidth: 420, backgroundColor: t.surface, borderRadius: radius.lg, padding: space.xl, gap: space.md }}>
          <Text variant="heading">{req.title}</Text>
          {req.message ? <Text muted>{req.message}</Text> : null}
          <Row style={{ justifyContent: 'flex-end', gap: space.sm, marginTop: space.sm }}>
            {req.kind === 'confirm' ? <Button small kind="ghost" title="Cancel" onPress={() => close(false)} /> : null}
            <Button small kind={req.destructive ? 'danger' : 'primary'} title={req.confirmLabel} onPress={() => close(true)} />
          </Row>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
