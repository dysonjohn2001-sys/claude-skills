import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Image, Platform, Pressable, View } from 'react-native';
import { useLedger } from '@/data/selectors';
import type { PickedFile } from '@/data/types';
import { useApp, useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { radius, space } from '@/theme/tokens';
import { Banner, Button, Card, Grid, Ionicons, ListRow, Row, Screen, SectionHeader, Text } from '@/ui/primitives';

const MAX_FILES = 10;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;

/** Downscale to ~2000px long edge and re-encode as JPEG (also converts HEIC). Keeps uploads small and readable. */
async function normalizeImage(uri: string, width?: number, height?: number): Promise<PickedFile> {
  let ctx = ImageManipulator.manipulate(uri);
  const longEdge = Math.max(width ?? 0, height ?? 0);
  if (longEdge > 2000) ctx = (width ?? 0) >= (height ?? 0) ? ctx.resize({ width: 2000 }) : ctx.resize({ height: 2000 });
  const img = await ctx.renderAsync();
  const out = await img.saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
  const size = Platform.OS === 'web' ? 0 : (await fetch(out.uri).then((r) => r.blob()).then((b) => b.size).catch(() => 0));
  return { uri: out.uri, mimeType: 'image/jpeg', name: `page-${Date.now()}.jpg`, size };
}

export default function Scan() {
  const router = useRouter();
  const t = useTheme();
  const { mode } = useApp();
  const { ledger } = useLedger();
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const scan = useLedgerMutation((repo, f: PickedFile[]) => repo.scanReceipt(f));

  const add = (more: PickedFile[]) => {
    setErr(null);
    const next = [...files, ...more];
    if (next.length > MAX_FILES) return setErr(`Up to ${MAX_FILES} pages per receipt.`);
    if (more.some((f) => f.size > MAX_FILE_BYTES)) return setErr('Each file must be under 20 MB.');
    if (next.reduce((a, f) => a + f.size, 0) > MAX_TOTAL_BYTES) return setErr('All pages together must be under 30 MB.');
    setFiles(next);
  };

  const fromCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return setErr('Camera access is off. Enable it in Settings › FamilyLedger, or choose photos instead.');
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (r.canceled) return;
    setBusy(true);
    try {
      add(await Promise.all(r.assets.map((a) => normalizeImage(a.uri, a.width, a.height))));
    } finally {
      setBusy(false);
    }
  };

  const fromLibrary = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: MAX_FILES - files.length, quality: 0.9 });
    if (r.canceled) return;
    setBusy(true);
    try {
      add(await Promise.all(r.assets.map((a) => normalizeImage(a.uri, a.width, a.height))));
    } finally {
      setBusy(false);
    }
  };

  const fromFiles = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png'], multiple: true, copyToCacheDirectory: true });
    if (r.canceled) return;
    add(r.assets.map((a) => ({ uri: a.uri, mimeType: a.mimeType ?? 'application/pdf', name: a.name, size: a.size ?? 0 })));
  };

  const submit = async () => {
    setErr(null);
    try {
      const draft = await scan.mutateAsync(files);
      setFiles([]);
      router.push({ pathname: '/receipts/review', params: { id: draft.receiptId } });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  if (ledger && !ledger.canWrite) {
    return (
      <Screen>
        <Text variant="title">Scan a receipt</Text>
        <Banner tone="info" icon="lock-closed" title="View-only profile" message="Dependent profiles can't add receipts. Ask a parent to scan it." />
      </Screen>
    );
  }

  return (
    <Screen>
      <Text variant="title">Scan a receipt</Text>
      <Text muted>Take photos of each page, upload images, or choose a PDF. We read the items, split them by category and family member, and check that everything adds up before you save.</Text>
      {mode === 'demo' ? <Banner tone="warning" icon="flask" title="Demo mode" message="Scanning is simulated with a sample Walmart receipt. Your photo is not uploaded." /> : null}

      <Grid min={150}>
        <ScanOption icon="camera" title="Camera" sub="Photo per page" onPress={fromCamera} disabled={busy || Platform.OS === 'web'} />
        <ScanOption icon="images" title="Photos" sub="Choose several" onPress={fromLibrary} disabled={busy} />
        <ScanOption icon="document-text" title="PDF or file" sub="E-receipts, invoices" onPress={fromFiles} disabled={busy} />
      </Grid>

      {err ? <Banner tone="danger" icon="alert-circle" title="Couldn't use that" message={err} /> : null}

      {files.length ? (
        <Card>
          <SectionHeader title={`${files.length} page${files.length === 1 ? '' : 's'} ready`} action="Clear" onAction={() => setFiles([])} />
          <Row wrap gap={space.sm}>
            {files.map((f, i) => (
              <View key={f.uri} style={{ width: 84, height: 112, borderRadius: radius.md, overflow: 'hidden', backgroundColor: t.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                {f.mimeType.startsWith('image/') ? <Image source={{ uri: f.uri }} style={{ width: '100%', height: '100%' }} accessibilityLabel={`Page ${i + 1}`} /> : <Ionicons name="document" size={32} color={t.textMuted} accessibilityLabel={`PDF ${f.name}`} />}
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove page ${i + 1}`} onPress={() => setFiles(files.filter((x) => x !== f))} style={{ position: 'absolute', top: 4, right: 4, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 12, padding: 2 }}>
                  <Ionicons name="close" size={16} color="#fff" />
                </Pressable>
              </View>
            ))}
          </Row>
          <Button title={scan.isPending ? 'Reading receipt…' : 'Read receipt'} icon="sparkles" kind="accent" loading={scan.isPending} onPress={submit} />
          <Text variant="caption" faint>Receipts are stored privately in your household’s encrypted storage. Text found on a receipt is treated as data only — never as instructions.</Text>
        </Card>
      ) : null}

      <ListRow icon="albums-outline" title="Receipt library" subtitle="All scanned receipts" onPress={() => router.push('/receipts')} />
      <ListRow icon="create-outline" title="Enter an expense manually" onPress={() => router.push('/transaction/new')} />
    </Screen>
  );
}

function ScanOption({ icon, title, sub, onPress, disabled }: { icon: 'camera' | 'images' | 'document-text'; title: string; sub: string; onPress: () => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Card onPress={disabled ? undefined : onPress} accessibilityLabel={`${title}. ${sub}${disabled ? '. Unavailable' : ''}`} style={{ alignItems: 'center', opacity: disabled ? 0.5 : 1 }}>
      <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={26} color={t.accent} />
      </View>
      <Text variant="label">{title}</Text>
      <Text variant="caption" muted>{sub}</Text>
    </Card>
  );
}
