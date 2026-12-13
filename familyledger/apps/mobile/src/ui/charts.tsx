import { formatMoney } from '@familyledger/core';
import { View } from 'react-native';
import { BarChart, LineChart, PieChart } from 'react-native-gifted-charts';
import { useTheme } from '@/theme/ThemeContext';
import { Row, Text } from './primitives';

const short = (cents: number) => formatMoney(cents, { compact: true });

export interface BarDatum {
  label: string;
  value: number; // cents
  secondary?: number; // comparison bar (cents)
  estimate?: boolean;
  onPress?: () => void;
}

/** Monthly bars; projected/estimated bars are drawn hatched-light with an "est." label so they are never mistaken for actuals. */
export function MonthlyBars({ data, width, height = 180 }: { data: BarDatum[]; width: number; height?: number }) {
  const t = useTheme();
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, d.secondary ?? 0)));
  const barWidth = Math.max(10, Math.min(28, (width - 60) / Math.max(1, data.length) - 10));
  return (
    <View accessibilityLabel={`Bar chart: ${data.map((d) => `${d.label} ${formatMoney(d.value)}${d.estimate ? ' estimated' : ''}`).join(', ')}`}>
      <BarChart
        data={data.map((d) => ({
          value: d.value / 100,
          label: d.label,
          frontColor: d.estimate ? t.accent + '55' : t.accent,
          borderColor: d.estimate ? t.accent : undefined,
          borderWidth: d.estimate ? 1 : 0,
          onPress: d.onPress,
          topLabelComponent: d.estimate ? () => <Text variant="caption" faint style={{ fontSize: 9 }}>est.</Text> : undefined,
        }))}
        width={width - 50}
        height={height}
        barWidth={barWidth}
        spacing={Math.max(6, (width - 60) / Math.max(1, data.length) - barWidth)}
        maxValue={(max / 100) * 1.15}
        noOfSections={4}
        roundedTop
        hideRules={false}
        rulesColor={t.border}
        rulesType="solid"
        yAxisThickness={0}
        xAxisColor={t.border}
        yAxisTextStyle={{ color: t.textFaint, fontSize: 10 }}
        xAxisLabelTextStyle={{ color: t.textMuted, fontSize: 10 }}
        formatYLabel={(v: string) => short(Number(v) * 100)}
        isAnimated
      />
    </View>
  );
}

export interface Slice {
  label: string;
  value: number;
  color: string;
  onPress?: () => void;
}

export function Donut({ slices, centerLabel, centerValue, size = 180 }: { slices: Slice[]; centerLabel: string; centerValue: string; size?: number }) {
  const t = useTheme();
  const total = slices.reduce((s, x) => s + x.value, 0);
  return (
    <Row style={{ alignItems: 'center', flexWrap: 'wrap' }} gap={16}>
      <View accessibilityLabel={`${centerLabel} ${centerValue}. ${slices.map((s) => `${s.label} ${formatMoney(s.value)}`).join(', ')}`}>
        <PieChart
          data={total > 0 ? slices.map((s) => ({ value: s.value, color: s.color, onPress: s.onPress })) : [{ value: 1, color: t.surfaceAlt }]}
          donut
          radius={size / 2}
          innerRadius={size / 2 - 22}
          innerCircleColor={t.surface}
          centerLabelComponent={() => (
            <View style={{ alignItems: 'center' }}>
              <Text variant="caption" muted>
                {centerLabel}
              </Text>
              <Text variant="heading">{centerValue}</Text>
            </View>
          )}
        />
      </View>
      <View style={{ flex: 1, minWidth: 140, gap: 6 }}>
        {slices.slice(0, 7).map((s) => (
          <Row key={s.label} gap={8}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: s.color }} />
            <Text variant="caption" style={{ flex: 1 }} numberOfLines={1}>
              {s.label}
            </Text>
            <Text variant="caption" muted>
              {total ? Math.round((s.value / total) * 100) : 0}%
            </Text>
          </Row>
        ))}
      </View>
    </Row>
  );
}

/** Cumulative daily spend vs. a comparison line (previous period). */
export function TrendLine({ current, previous, width, height = 160 }: { current: number[]; previous?: number[]; width: number; height?: number }) {
  const t = useTheme();
  const max = Math.max(1, ...current, ...(previous ?? []));
  return (
    <View accessibilityLabel={`Cumulative spending ${formatMoney(current.at(-1) ?? 0)} so far${previous?.length ? `, compared with ${formatMoney(previous[Math.min(previous.length, current.length) - 1] ?? 0)} at the same point last period` : ''}`}>
      <LineChart
        data={current.map((v) => ({ value: v / 100 }))}
        data2={previous?.map((v) => ({ value: v / 100 }))}
        width={width - 50}
        height={height}
        maxValue={(max / 100) * 1.1}
        noOfSections={3}
        spacing={(width - 70) / Math.max(1, Math.max(current.length, previous?.length ?? 0) - 1)}
        color1={t.accent}
        color2={t.textFaint}
        strokeDashArray2={[4, 4]}
        thickness={2.5}
        hideDataPoints
        areaChart
        startFillColor1={t.accent}
        startOpacity={0.25}
        endOpacity={0.02}
        startFillColor2="transparent"
        rulesColor={t.border}
        yAxisThickness={0}
        xAxisColor={t.border}
        yAxisTextStyle={{ color: t.textFaint, fontSize: 10 }}
        formatYLabel={(v: string) => short(Number(v) * 100)}
        curved
      />
    </View>
  );
}
