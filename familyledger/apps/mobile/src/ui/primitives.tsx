import Ionicons from '@expo/vector-icons/Ionicons';
import { formatMoney } from '@familyledger/core';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentProps, ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text as RNText,
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeContext';
import { radius, space, type } from '@/theme/tokens';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export { Ionicons };

const tap = () => {
  if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => {});
};

/** iPad / wide layouts center content in a readable column. */
export function useLayout() {
  const { width } = useWindowDimensions();
  const wide = width >= 768;
  return { wide, width, columns: width >= 1100 ? 3 : wide ? 2 : 1, contentWidth: Math.min(width, wide ? 1040 : width) };
}

type TextVariant = 'display' | 'title' | 'heading' | 'body' | 'label' | 'caption';
export function Text({ variant = 'body', muted, faint, color, style, children, numberOfLines, accessibilityLabel }: { variant?: TextVariant; muted?: boolean; faint?: boolean; color?: string; style?: StyleProp<TextStyle>; children: ReactNode; numberOfLines?: number; accessibilityLabel?: string }) {
  const t = useTheme();
  return (
    <RNText accessibilityLabel={accessibilityLabel} numberOfLines={numberOfLines} style={[type[variant], { color: color ?? (faint ? t.textFaint : muted ? t.textMuted : t.text) }, style]}>
      {children}
    </RNText>
  );
}

export function Money({ cents, variant = 'body', signed, compact, color, style, estimate }: { cents: number; variant?: TextVariant; signed?: boolean; compact?: boolean; color?: string; style?: StyleProp<TextStyle>; estimate?: boolean }) {
  const text = formatMoney(cents, { signed, compact });
  return (
    <Text variant={variant} color={color} style={[type.money, style]} accessibilityLabel={`${estimate ? 'Estimated ' : ''}${text}`}>
      {estimate ? '≈ ' : ''}
      {text}
    </Text>
  );
}

export function Screen({ children, scroll = true, refreshing, onRefresh, padded = true, edges = ['top'] }: { children: ReactNode; scroll?: boolean; refreshing?: boolean; onRefresh?: () => void; padded?: boolean; edges?: ('top' | 'bottom')[] }) {
  const t = useTheme();
  const { contentWidth } = useLayout();
  const inner = <View style={{ width: '100%', maxWidth: contentWidth, alignSelf: 'center', padding: padded ? space.lg : 0, gap: space.lg, paddingBottom: 120 }}>{children}</View>;
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: t.bg }}>
      {scroll ? (
        <ScrollView keyboardShouldPersistTaps="handled" refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={t.accent} /> : undefined}>
          {inner}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{inner}</View>
      )}
    </SafeAreaView>
  );
}

export function Card({ children, style, onPress, accessibilityLabel }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; accessibilityLabel?: string }) {
  const t = useTheme();
  const base: ViewStyle = { backgroundColor: t.surface, borderRadius: radius.lg, padding: space.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: t.border, gap: space.md };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={() => (tap(), onPress())} style={({ pressed }) => [base, { opacity: pressed ? 0.85 : 1 }, style]}>
      {children}
    </Pressable>
  );
}

export function HeroCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <LinearGradient colors={t.hero} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[{ borderRadius: radius.xl, padding: space.xl, gap: space.md }, style]}>
      {children}
    </LinearGradient>
  );
}

export function Row({ children, style, gap = space.md, wrap }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number; wrap?: boolean }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap, flexWrap: wrap ? 'wrap' : 'nowrap' }, style]}>{children}</View>;
}

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const t = useTheme();
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: space.sm }}>
      <Text variant="heading" accessibilityLabel={title}>
        {title}
      </Text>
      {action && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} hitSlop={10}>
          <Text variant="label" color={t.accent}>
            {action}
          </Text>
        </Pressable>
      ) : null}
    </Row>
  );
}

type ButtonKind = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger';
export function Button({ title, onPress, kind = 'primary', icon, loading, disabled, style, accessibilityHint, small }: { title: string; onPress: () => void; kind?: ButtonKind; icon?: IconName; loading?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>; accessibilityHint?: string; small?: boolean }) {
  const t = useTheme();
  const colors: Record<ButtonKind, { bg: string; fg: string; border?: string }> = {
    primary: { bg: t.dark ? t.accent : t.primary, fg: t.dark ? t.onAccent : t.onPrimary },
    accent: { bg: t.accent, fg: t.onAccent },
    secondary: { bg: t.surface, fg: t.text, border: t.border },
    ghost: { bg: 'transparent', fg: t.accent },
    danger: { bg: t.dangerSoft, fg: t.danger },
  };
  const c = colors[kind];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      accessibilityHint={accessibilityHint}
      disabled={off}
      onPress={() => (tap(), onPress())}
      style={({ pressed }) => [
        { backgroundColor: c.bg, borderColor: c.border ?? 'transparent', borderWidth: c.border ? 1 : 0, borderRadius: radius.md, paddingVertical: small ? 8 : 14, paddingHorizontal: small ? 12 : 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: off ? 0.5 : pressed ? 0.85 : 1, minHeight: small ? 36 : 48 },
        style,
      ]}>
      {loading ? <ActivityIndicator color={c.fg} /> : icon ? <Ionicons name={icon} size={small ? 16 : 18} color={c.fg} /> : null}
      <Text variant="label" color={c.fg} style={{ fontSize: small ? 13 : 15 }}>
        {title}
      </Text>
    </Pressable>
  );
}

export function IconButton({ icon, onPress, label, color, size = 22 }: { icon: IconName; onPress: () => void; label: string; color?: string; size?: number }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => (tap(), onPress())} hitSlop={10} style={({ pressed }) => ({ padding: 6, opacity: pressed ? 0.6 : 1 })}>
      <Ionicons name={icon} size={size} color={color ?? t.text} />
    </Pressable>
  );
}

export function ListRow({ title, subtitle, right, icon, iconColor, onPress, accessibilityLabel, chevron = !!onPress }: { title: string; subtitle?: string; right?: ReactNode; icon?: IconName; iconColor?: string; onPress?: () => void; accessibilityLabel?: string; chevron?: boolean }) {
  const t = useTheme();
  const content = (
    <Row style={{ paddingVertical: space.md }}>
      {icon ? (
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: (iconColor ?? t.accent) + '22', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={icon} size={18} color={iconColor ?? t.accent} />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={1} style={{ fontWeight: '600' }}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" muted numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
      {chevron ? <Ionicons name="chevron-forward" size={16} color={t.textFaint} /> : null}
    </Row>
  );
  if (!onPress) return content;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} onPress={() => (tap(), onPress())} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      {content}
    </Pressable>
  );
}

export function Divider() {
  const t = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.border }} />;
}

export function Badge({ label, tone = 'neutral', icon }: { label: string; tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent'; icon?: IconName }) {
  const t = useTheme();
  const map = {
    neutral: [t.surfaceAlt, t.textMuted],
    success: [t.successSoft, t.success],
    warning: [t.warningSoft, t.warning],
    danger: [t.dangerSoft, t.danger],
    info: [t.surfaceAlt, t.info],
    accent: [t.accentSoft, t.accent],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <Row gap={4} style={{ backgroundColor: bg, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, alignSelf: 'flex-start' }}>
      {icon ? <Ionicons name={icon} size={12} color={fg} /> : null}
      <Text variant="caption" color={fg}>
        {label}
      </Text>
    </Row>
  );
}

export function ProgressBar({ value, color, height = 8, accessibilityLabel }: { value: number; color?: string; height?: number; accessibilityLabel?: string }) {
  const t = useTheme();
  const pct = Math.max(0, Math.min(1, value));
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={accessibilityLabel} accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }} style={{ height, borderRadius: height, backgroundColor: t.surfaceAlt, overflow: 'hidden' }}>
      <View style={{ width: `${pct * 100}%`, height, backgroundColor: color ?? t.accent, borderRadius: height }} />
    </View>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const t = useTheme();
  return (
    <Row gap={4} style={{ backgroundColor: t.surfaceAlt, padding: 4, borderRadius: radius.md }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => (tap(), onChange(o.value))} style={{ flex: 1, paddingVertical: 8, borderRadius: radius.sm, backgroundColor: on ? t.surface : 'transparent', alignItems: 'center' }}>
            <Text variant="label" color={on ? t.text : t.textMuted}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </Row>
  );
}

export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress: () => void; icon?: IconName }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={() => (tap(), onPress())} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: selected ? t.accent : t.surface, borderWidth: 1, borderColor: selected ? t.accent : t.border }}>
      {icon ? <Ionicons name={icon} size={14} color={selected ? t.onAccent : t.textMuted} /> : null}
      <Text variant="label" color={selected ? t.onAccent : t.text}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Field({ label, error, hint, ...props }: TextInputProps & { label: string; error?: string; hint?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text variant="label" muted>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={t.textFaint}
        {...props}
        style={[{ backgroundColor: t.surface, color: t.text, borderWidth: 1, borderColor: error ? t.danger : t.border, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, minHeight: 48 }, props.style]}
      />
      {error ? (
        <Text variant="caption" color={t.danger}>
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" faint>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  const t = useTheme();
  return (
    <View accessibilityLabel={label} style={{ padding: space.xxl, alignItems: 'center', gap: space.md }}>
      <ActivityIndicator color={t.accent} size="large" />
      <Text muted>{label}</Text>
    </View>
  );
}

export function EmptyState({ icon = 'leaf-outline', title, message, action, onAction }: { icon?: IconName; title: string; message?: string; action?: string; onAction?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ padding: space.xxl, alignItems: 'center', gap: space.md }}>
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={28} color={t.accent} />
      </View>
      <Text variant="heading" style={{ textAlign: 'center' }}>
        {title}
      </Text>
      {message ? (
        <Text muted style={{ textAlign: 'center' }}>
          {message}
        </Text>
      ) : null}
      {action && onAction ? <Button title={action} onPress={onAction} kind="accent" /> : null}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useTheme();
  const message = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <View accessibilityRole="alert" style={{ padding: space.xl, alignItems: 'center', gap: space.md }}>
      <Ionicons name="cloud-offline-outline" size={32} color={t.danger} />
      <Text variant="heading">Couldn’t load this</Text>
      <Text muted style={{ textAlign: 'center' }}>
        {message}
      </Text>
      {onRetry ? <Button title="Try again" onPress={onRetry} kind="secondary" icon="refresh" /> : null}
    </View>
  );
}

export function Banner({ tone = 'info', icon, title, message, action, onAction }: { tone?: 'info' | 'warning' | 'danger' | 'success'; icon?: IconName; title: string; message?: string; action?: string; onAction?: () => void }) {
  const t = useTheme();
  const [bg, fg] = tone === 'warning' ? [t.warningSoft, t.warning] : tone === 'danger' ? [t.dangerSoft, t.danger] : tone === 'success' ? [t.successSoft, t.success] : [t.surfaceAlt, t.info];
  return (
    <View accessibilityRole="summary" style={{ backgroundColor: bg, borderRadius: radius.md, padding: space.md, gap: 6 }}>
      <Row gap={8}>
        <Ionicons name={icon ?? (tone === 'warning' ? 'alert-circle' : tone === 'danger' ? 'warning' : tone === 'success' ? 'checkmark-circle' : 'information-circle')} size={18} color={fg} />
        <Text variant="label" color={fg} style={{ flex: 1 }}>
          {title}
        </Text>
        {action && onAction ? (
          <Pressable accessibilityRole="button" onPress={onAction} hitSlop={8}>
            <Text variant="label" color={fg} style={{ textDecorationLine: 'underline' }}>
              {action}
            </Text>
          </Pressable>
        ) : null}
      </Row>
      {message ? (
        <Text variant="caption" color={fg}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}

export function Stat({ label, cents, sub, tone, estimate }: { label: string; cents: number; sub?: string; tone?: 'positive' | 'negative'; estimate?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: 4, flex: 1, minWidth: 140 }}>
      <Text variant="caption" muted>
        {label}
        {estimate ? ' · estimate' : ''}
      </Text>
      <Money cents={cents} variant="heading" estimate={estimate} color={tone === 'positive' ? t.success : tone === 'negative' ? t.danger : undefined} />
      {sub ? (
        <Text variant="caption" faint>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

export function Grid({ children, min = 300 }: { children: ReactNode; min?: number }) {
  const { width, contentWidth } = useLayout();
  const cols = Math.max(1, Math.floor(Math.min(width, contentWidth) / min));
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.lg }}>{Array.isArray(children) ? children.map((c, i) => <View key={i} style={{ flexBasis: cols > 1 ? `${100 / cols - 6}%` : '100%', flexGrow: 1 }}>{c}</View>) : children}</View>;
}
