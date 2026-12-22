'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, ScatterChart } from 'echarts/charts';
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';
import { type PackedSeries, unpackSeries, breakGaps } from '@/lib/trace';

echarts.use([
  LineChart,
  BarChart,
  ScatterChart,
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  CanvasRenderer,
]);

function palette() {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string) => s.getPropertyValue(n).trim();
  return {
    text: v('--text'),
    muted: v('--muted'),
    line: v('--line'),
    surface: v('--surface'),
    accent: v('--accent'),
    danger: v('--danger'),
    warn: v('--warn'),
    twitch: v('--twitch'),
    kick: v('--kick-ink'),
    sev: { mild: v('--sev-mild'), moderate: v('--sev-moderate'), significant: v('--sev-significant') },
  };
}
type Pal = ReturnType<typeof palette>;

/** Hex colour (#rrggbb) with alpha, for gradients and fills derived from theme tokens. */
function alpha(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/**
 * Mounts an ECharts instance lazily (only once the container is near the viewport), keeps a single
 * instance for the component's lifetime and pushes new options on data or theme changes instead of
 * disposing and re-creating the chart.
 */
function useChart(build: (p: Pal) => EChartsCoreOption, deps: unknown[], height: number, label?: string) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const [visible, setVisible] = useState(false);
  const [themeTick, setThemeTick] = useState(0);

  useEffect(() => {
    const on = () => setThemeTick((t) => t + 1);
    window.addEventListener('chosview:theme', on);
    return () => window.removeEventListener('chosview:theme', on);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '300px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!visible || !el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => chart.resize());
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [visible]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const option = build(palette());
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    chart.setOption(still ? { ...option, animation: false } : option, { notMerge: true, lazyUpdate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, themeTick, ...deps]);

  return (
    <div
      ref={ref}
      style={{ height }}
      className={visible ? 'w-full' : 'skeleton w-full opacity-40'}
      role={label ? 'img' : undefined}
      aria-label={label}
    />
  );
}

const nf = new Intl.NumberFormat('es-ES');
const tfmt = (ms: number) =>
  new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ms));

function axisBase(p: Pal) {
  return {
    axisLine: { lineStyle: { color: p.line } },
    axisLabel: { color: p.muted, fontSize: 11 },
    splitLine: { lineStyle: { color: p.line, opacity: 0.5 } },
  };
}

export interface TraceBand {
  start: string;
  end: string;
  severity: number;
  label: string;
  index: number;
}
export interface TraceEvent {
  t: string;
  label: string;
}

/** The signature ChosView view: audience trace with anomaly bands (numbered evidence) and recorded events. */
export function TraceChart({
  points,
  bands = [],
  events = [],
  height = 320,
  chat,
}: {
  points: PackedSeries;
  bands?: TraceBand[];
  events?: TraceEvent[];
  height?: number;
  chat?: PackedSeries;
}) {
  const data = useMemo(() => unpackSeries(points), [points]);
  const lineData = useMemo(() => breakGaps(data), [data]);
  const staleData = useMemo(() => (points.stale ?? []).map((i) => data[i]!), [points, data]);
  const chatData = useMemo(() => (chat ? unpackSeries(chat) : []), [chat]);
  return useChart(
    (p) => ({
      animationDuration: 900,
      grid: { left: 56, right: chatData.length ? 56 : 18, top: 26, bottom: 54 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: p.surface,
        borderColor: p.line,
        textStyle: { color: p.text, fontSize: 12 },
        valueFormatter: (v: unknown) => (typeof v === 'number' ? nf.format(v) : '—'),
      },
      legend: chatData.length
        ? {
            top: 0,
            right: 0,
            textStyle: { color: p.muted, fontSize: 11 },
            data: ['Espectadores', 'Mensajes/min'],
          }
        : undefined,
      xAxis: { type: 'time', ...axisBase(p), splitLine: { show: false } },
      yAxis: [
        {
          type: 'value',
          ...axisBase(p),
          axisLabel: {
            color: p.muted,
            fontSize: 11,
            formatter: (v: number) => new Intl.NumberFormat('es-ES', { notation: 'compact' }).format(v),
          },
        },
        ...(chatData.length ? [{ type: 'value', ...axisBase(p), splitLine: { show: false } }] : []),
      ],
      dataZoom: [
        { type: 'inside' },
        {
          type: 'slider',
          height: 20,
          bottom: 8,
          borderColor: p.line,
          textStyle: { color: p.muted },
          fillerColor: alpha(p.accent, 0.12),
          handleStyle: { color: p.surface, borderColor: p.muted },
          moveHandleSize: 0,
          dataBackground: { lineStyle: { color: p.muted, opacity: 0.5 }, areaStyle: { opacity: 0 } },
        },
      ],
      series: [
        {
          name: 'Espectadores',
          type: 'line',
          showSymbol: false,
          sampling: 'lttb',
          lineStyle: { width: 1.6, color: p.accent },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: alpha(p.accent, 0.22) },
              { offset: 1, color: alpha(p.accent, 0) },
            ]),
          },
          data: lineData,
          connectNulls: false,
          markArea: {
            silent: false,
            data: bands.map((b) => [
              {
                name: String(b.index),
                xAxis: b.start,
                itemStyle: {
                  color:
                    b.severity >= 0.6 ? p.sev.significant : b.severity >= 0.3 ? p.sev.moderate : p.sev.mild,
                  opacity: 0.14,
                },
                label: {
                  show: true,
                  position: 'insideTop',
                  color: p.text,
                  fontSize: 11,
                  fontWeight: 600,
                  formatter: `#${b.index}`,
                },
              },
              { xAxis: b.end },
            ]),
          },
          markLine: {
            symbol: 'none',
            silent: true,
            label: { color: p.muted, fontSize: 10, formatter: '{b}', position: 'insideEndTop' },
            lineStyle: { color: p.muted, type: 'dashed', width: 1 },
            data: events.map((e) => ({ name: e.label, xAxis: e.t })),
          },
        },
        {
          name: 'Muestras en caché',
          type: 'scatter',
          symbolSize: 5,
          itemStyle: { color: p.muted },
          data: staleData,
          tooltip: { valueFormatter: (v: unknown) => `${nf.format(Number(v))} (posible caché)` },
        },
        ...(chatData.length
          ? [
              {
                name: 'Mensajes/min',
                type: 'bar',
                yAxisIndex: 1,
                barMaxWidth: 4,
                itemStyle: { color: p.muted, opacity: 0.45 },
                data: chatData,
              },
            ]
          : []),
      ],
    }),
    [lineData, staleData, chatData, bands, events],
    height,
    'Evolución de espectadores en el tiempo',
  );
}

export interface CompareSeries {
  name: string;
  platform: 'twitch' | 'kick';
  points: [string, number][];
}

const SERIES_COLORS = ['#f0b429', '#7aa7ff', '#e5484d', '#46c08a', '#c38cff', '#5ad1e6'];

export function CompareChart({
  series,
  height = 340,
  unit,
}: {
  series: CompareSeries[];
  height?: number;
  unit: string;
}) {
  return useChart(
    (p) => ({
      animationDuration: 700,
      grid: { left: 56, right: 18, top: 34, bottom: 54 },
      legend: { top: 0, left: 0, textStyle: { color: p.text, fontSize: 12 } },
      tooltip: {
        trigger: 'axis',
        backgroundColor: p.surface,
        borderColor: p.line,
        textStyle: { color: p.text, fontSize: 12 },
        valueFormatter: (v: unknown) =>
          v === null || v === undefined ? '—' : `${nf.format(Math.round(Number(v) * 10) / 10)}${unit}`,
      },
      xAxis: { type: 'time', ...axisBase(p), splitLine: { show: false } },
      yAxis: { type: 'value', ...axisBase(p) },
      dataZoom: [
        { type: 'inside' },
        {
          type: 'slider',
          height: 20,
          bottom: 8,
          borderColor: p.line,
          textStyle: { color: p.muted },
          fillerColor: alpha(p.accent, 0.12),
          moveHandleSize: 0,
        },
      ],
      series: series.map((s, i) => ({
        name: s.name,
        type: 'line',
        showSymbol: false,
        sampling: 'lttb',
        lineStyle: {
          width: 1.6,
          color: SERIES_COLORS[i % SERIES_COLORS.length],
          type: s.platform === 'kick' ? 'dashed' : 'solid',
        },
        itemStyle: { color: SERIES_COLORS[i % SERIES_COLORS.length] },
        data: breakGaps(s.points.map(([t, v]): [number, number] => [Date.parse(t), v])),
        connectNulls: false,
      })),
    }),
    [series, unit],
    height,
    `Comparativa: ${series.map((x) => x.name).join(', ')}`,
  );
}

export function Bars({
  labels,
  values,
  height = 220,
  unit = '',
}: {
  labels: string[];
  values: number[];
  height?: number;
  unit?: string;
}) {
  return useChart(
    (p) => ({
      grid: { left: 48, right: 12, top: 12, bottom: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: p.surface,
        borderColor: p.line,
        textStyle: { color: p.text, fontSize: 12 },
        valueFormatter: (v: unknown) => `${nf.format(Number(v))}${unit}`,
      },
      xAxis: { type: 'category', data: labels, ...axisBase(p), splitLine: { show: false } },
      yAxis: { type: 'value', ...axisBase(p) },
      series: [
        {
          type: 'bar',
          data: values,
          barMaxWidth: 22,
          itemStyle: { color: p.accent, borderRadius: [3, 3, 0, 0] },
        },
      ],
    }),
    [labels.join('|'), values.join(',')],
    height,
  );
}

export { tfmt };
