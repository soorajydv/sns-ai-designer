import type { SizeMeasurement } from '../types';

type Values = Record<SizeMeasurement, number>;
type Line = [number, number, number, number];

/** The pieces drawn to scale from the entered numbers, with one measurement marked on them. */
export function PatternDiagram({
  values: v,
  active,
  label,
}: {
  values: Values;
  active: SizeMeasurement;
  label: string;
}) {
  if (Object.values(v).some((n) => !(n > 0)))
    return <p className="diagram-empty">Fill in every measurement to see the pattern.</p>;

  const width = Math.max(v.chest, v.shoulder, v.bicep, v.sleeveOpening, v.collarLength);
  const c = width / 2;
  const half = v.chest / 2;
  const tip = v.shoulder / 2;
  const neck = v.neckWidth / 2;
  const sleeveTop = v.length + 9;
  const bicep = v.bicep / 2;
  const hem = v.sleeveOpening / 2;
  const underarm = sleeveTop + v.capHeight;
  const sleeveEnd = sleeveTop + v.sleeveLength;
  const collarTop = sleeveEnd + 9;
  const height = collarTop + v.collarHeight;

  const side = (s: 1 | -1) =>
    `${c + s * (tip - 1.8)} ${v.shoulderDrop + (v.armhole - v.shoulderDrop) * 0.55} ${c + s * (tip - 0.5)} ${v.armhole - 1} ${c + s * half} ${v.armhole}`;
  const body = `M ${c - neck} 0 L ${c - tip} ${v.shoulderDrop} C ${side(-1)} V ${v.length} H ${c + half} V ${v.armhole} C ${c + tip - 0.5} ${v.armhole - 1} ${c + tip - 1.8} ${v.shoulderDrop + (v.armhole - v.shoulderDrop) * 0.55} ${c + tip} ${v.shoulderDrop} L ${c + neck} 0`;
  const neckline = (depth: number) =>
    `C ${c + neck} ${depth * 0.75} ${c + neck * 0.6} ${depth} ${c} ${depth} C ${c - neck * 0.6} ${depth} ${c - neck} ${depth * 0.75} ${c - neck} 0`;
  const sleeve = `M ${c - bicep} ${underarm} C ${c - bicep * 0.62} ${sleeveTop + v.capHeight * 0.86} ${c - bicep * 0.55} ${sleeveTop} ${c} ${sleeveTop} C ${c + bicep * 0.55} ${sleeveTop} ${c + bicep * 0.62} ${sleeveTop + v.capHeight * 0.86} ${c + bicep} ${underarm} L ${c + hem} ${sleeveEnd} H ${c - hem} Z`;

  const lines: Record<SizeMeasurement, Line> = {
    chest: [c - half, v.armhole, c + half, v.armhole],
    length: [c + neck, 0, c + neck, v.length],
    shoulder: [c - tip, v.shoulderDrop, c + tip, v.shoulderDrop],
    shoulderDrop: [c + tip, 0, c + tip, v.shoulderDrop],
    armhole: [c - tip, 0, c - tip, v.armhole],
    neckWidth: [c - neck, 0, c + neck, 0],
    frontNeckDepth: [c, 0, c, v.frontNeckDepth],
    backNeckDepth: [c, 0, c, v.backNeckDepth],
    sleeveLength: [c, sleeveTop, c, sleeveEnd],
    bicep: [c - bicep, underarm, c + bicep, underarm],
    capHeight: [c, sleeveTop, c, underarm],
    sleeveOpening: [c - hem, sleeveEnd, c + hem, sleeveEnd],
    collarLength: [c - v.collarLength / 2, collarTop, c + v.collarLength / 2, collarTop],
    collarHeight: [c, collarTop, c, collarTop + v.collarHeight],
  };
  const [x1, y1, x2, y2] = lines[active];
  const text = `${v[active]} cm`;
  const upright = x1 === x2;
  const tw = text.length * 2.5 + 3;
  // Keep the number readable: beside tall lines, above wide ones.
  const tx = upright ? x1 + 2 : (x1 + x2) / 2 - tw / 2;
  const ty = upright ? (y1 + y2) / 2 - 3.2 : y1 + 2;

  return (
    <figure className="diagram">
      <svg
        viewBox={`-5 -5 ${width + 10} ${height + 10}`}
        role="img"
        aria-label={`${label}: ${text}, marked on the pattern pieces`}
      >
        <path className="diagram-piece" d={`${body} ${neckline(v.frontNeckDepth)} Z`} />
        <path className="diagram-back" d={`M ${c + neck} 0 ${neckline(v.backNeckDepth)}`} />
        <path className="diagram-piece" d={sleeve} />
        <rect
          className="diagram-piece"
          x={c - v.collarLength / 2}
          y={collarTop}
          width={v.collarLength}
          height={v.collarHeight}
        />
        <line className="diagram-line" x1={x1} y1={y1} x2={x2} y2={y2} />
        <circle className="diagram-dot" cx={x1} cy={y1} r={1} />
        <circle className="diagram-dot" cx={x2} cy={y2} r={1} />
        <rect className="diagram-tag" x={tx} y={ty} width={tw} height={6.4} rx={1} />
        <text className="diagram-text" x={tx + tw / 2} y={ty + 4.7}>
          {text}
        </text>
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}
