import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatMoney } from "../ui";
import { axisTicks, dayLabel, type ChartPoint, type Pin } from "./collectionView";

type LabelProps = { viewBox?: { x?: number; y?: number }; pin: Pin; id: string };

/** The card picture on top of a day something was added. */
function PinPicture({ viewBox, pin, id }: LabelProps) {
  const x = (viewBox?.x ?? 0) - 14;
  const box = pin.line.isSealed;
  return (
    <g transform={`translate(${x} 2)`} aria-hidden="true">
      <clipPath id={id}>
        <rect width="28" height="39" rx="2" />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        {box && <rect width="28" height="39" fill="#fff" />}
        <image
          href={pin.line.imageUrl ?? undefined}
          width="28"
          height="39"
          preserveAspectRatio={box ? "xMidYMid meet" : "xMidYMid slice"}
        />
      </g>
    </g>
  );
}

function ChartTip({ active, payload }: { active?: boolean; payload?: readonly { payload?: ChartPoint }[] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="co-tip">
      <b>{formatMoney(p.cents)}</b>
      {sameDay(p.at) ? "Today" : dayLabel(p.at)}
    </div>
  );
}

const sameDay = (at: number) => Math.floor(at / 86_400_000) === Math.floor(Date.now() / 86_400_000);

/** The total over time: one line, today's dot, and pictures where cards came in. */
export default function ValueChart({
  series,
  pins,
  bands,
  label,
}: {
  series: readonly ChartPoint[];
  pins: readonly Pin[];
  /** Launch weeks inside the range, lightly shaded. */
  bands: readonly { from: number; to: number }[];
  /** Read out in place of the picture. */
  label: string;
}) {
  const ticks = axisTicks(series.map((p) => p.cents));
  const first = series[0]!;
  const last = series[series.length - 1]!;
  const ink = "var(--cx-ink)";
  const text = { fill: "var(--cx-muted)", fontSize: 12 };
  return (
    <div className="co-chart">
      <p className="cx-sr">{label}</p>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={series as ChartPoint[]} margin={{ top: 48, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={ink} strokeOpacity={0.18} />
          <XAxis
            dataKey="at"
            type="number"
            domain={[first.at, last.at]}
            ticks={[first.at, last.at]}
            interval={0}
            tickLine={false}
            axisLine={false}
            height={26}
            tick={(p: { x?: number | string; y?: number | string; payload?: { value: number } }) => {
              const end = p.payload?.value === last.at;
              return (
                <text x={p.x} y={Number(p.y) + 12} textAnchor={end ? "end" : "start"} {...text}>
                  {end ? "Today" : dayLabel(p.payload?.value ?? first.at)}
                </text>
              );
            }}
          />
          <YAxis
            type="number"
            domain={[ticks[0]!, ticks[ticks.length - 1]!]}
            ticks={ticks}
            interval={0}
            tickLine={false}
            axisLine={false}
            width={58}
            tickMargin={6}
            tick={text}
            tickFormatter={(v: number) => formatMoney(v)}
          />
          {bands.map((b) => (
            <ReferenceArea key={b.from} x1={b.from} x2={b.to} fill={ink} fillOpacity={0.12} />
          ))}
          <Tooltip
            content={<ChartTip />}
            cursor={{ stroke: ink, strokeOpacity: 0.6 }}
            isAnimationActive={false}
          />
          <Area
            dataKey="cents"
            stroke={ink}
            strokeWidth={2}
            fill={ink}
            fillOpacity={0.1}
            baseValue="dataMin"
            isAnimationActive={false}
            activeDot={{ r: 5, fill: ink, stroke: "var(--cx-bg)", strokeWidth: 2 }}
          />
          {pins.map((pin, i) => (
            <ReferenceLine
              key={`${pin.line.cardId}-${pin.at}`}
              x={pin.at}
              stroke={ink}
              strokeOpacity={0.6}
              label={<PinPicture pin={pin} id={`co-pin-${i}`} />}
            />
          ))}
          <ReferenceDot x={last.at} y={last.cents} r={5} fill={ink} stroke="var(--cx-bg)" strokeWidth={2} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
