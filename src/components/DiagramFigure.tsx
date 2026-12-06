import { StudyFigure } from '../../shared/types';

interface Props {
  figure: StudyFigure;
}

function buildAxesCurve(hint?: string): string {
  switch (hint) {
    case 'falling':
      return 'M 55 42 Q 160 75 410 165';
    case 'bell':
      return 'M 55 168 C 145 168, 175 42, 235 42 C 295 42, 325 168, 415 168';
    case 'wave':
      return 'M 55 105 C 105 35, 155 35, 195 105 C 235 175, 285 175, 330 105 C 365 50, 395 50, 420 105';
    case 'u_shape':
      return 'M 65 44 Q 235 205 405 44';
    case 'rising':
    default:
      return 'M 55 165 Q 200 135 410 42';
  }
}

export function DiagramFigure({ figure }: Props) {
  const nodes = figure.nodes || [];

  return (
    <figure className="study-figure">
      <div className="between" style={{ marginBottom: '0.65rem' }}>
        <span className="q-meta">FIG. — {figure.title}</span>
        <span className="mark-tag">{figure.kind}</span>
      </div>

      {figure.kind === 'axes' && figure.axes ? (
        <svg
          viewBox="0 0 460 215"
          className="figure-svg"
          role="img"
          aria-label={figure.title}
        >
          {/* Axes */}
          <line x1="48" y1="22" x2="48" y2="176" stroke="var(--ink)" strokeWidth="2" />
          <line x1="48" y1="176" x2="435" y2="176" stroke="var(--ink)" strokeWidth="2" />
          <polygon points="48,15 43,25 53,25" fill="var(--ink)" />
          <polygon points="442,176 432,171 432,181" fill="var(--ink)" />

          {/* Axis labels */}
          <text
            x="16"
            y="102"
            fill="var(--ink)"
            fontSize="11"
            fontFamily="var(--font-mono)"
            transform="rotate(-90 16 102)"
            textAnchor="middle"
          >
            {figure.axes.yLabel}
          </text>
          <text
            x="245"
            y="202"
            fill="var(--ink)"
            fontSize="11"
            fontFamily="var(--font-mono)"
            textAnchor="middle"
          >
            {figure.axes.xLabel}
          </text>

          {/* Curve */}
          <path
            d={buildAxesCurve(figure.axes.curveHint)}
            fill="none"
            stroke="var(--red)"
            strokeWidth="2.5"
          />

          {/* Key Points */}
          {(figure.axes.points || []).map((pt, idx) => {
            const cx = 56 + (Math.max(0, Math.min(100, pt.x)) / 100) * 360;
            const cy = 168 - (Math.max(0, Math.min(100, pt.y)) / 100) * 130;
            return (
              <g key={idx}>
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx}
                  y2="176"
                  stroke="var(--muted)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r="5"
                  fill="var(--hl)"
                  stroke="var(--ink)"
                  strokeWidth="2"
                />
                <text
                  x={cx}
                  y={Math.max(18, cy - 10)}
                  fill="var(--ink)"
                  fontSize="10.5"
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                  textAnchor="middle"
                >
                  {pt.label}
                </text>
              </g>
            );
          })}
        </svg>
      ) : figure.kind === 'hierarchy' && nodes.length > 1 ? (
        <div className="fig-hierarchy">
          <div className={`fig-node ${nodes[0].highlight ? 'hl' : ''}`}>
            <strong>{nodes[0].label}</strong>
            {nodes[0].sublabel && <span className="fig-sub">{nodes[0].sublabel}</span>}
          </div>
          <div className="fig-stem" aria-hidden="true" />
          <div className="fig-children">
            {nodes.slice(1).map((n) => (
              <div key={n.id} className={`fig-node ${n.highlight ? 'hl' : ''}`}>
                <strong>{n.label}</strong>
                {n.sublabel && <span className="fig-sub">{n.sublabel}</span>}
              </div>
            ))}
          </div>
        </div>
      ) : figure.kind === 'comparison' ? (
        <div className="fig-compare">
          {nodes.map((n) => (
            <div key={n.id} className={`fig-node ${n.highlight ? 'hl' : ''}`}>
              <strong>{n.label}</strong>
              {n.sublabel && <span className="fig-sub">{n.sublabel}</span>}
            </div>
          ))}
        </div>
      ) : (
        <div className="fig-flow">
          {nodes.map((n, idx) => {
            const edge = figure.edges?.find((e) => e.from === n.id);
            const showArrow = idx < nodes.length - 1 || figure.kind === 'cycle';
            return (
              <div key={n.id} className="fig-step-wrap">
                <div className={`fig-node ${n.highlight ? 'hl' : ''}`}>
                  <span className="fig-step-num">
                    {figure.kind === 'cycle' ? `0${idx + 1}` : ''}
                  </span>
                  <strong>{n.label}</strong>
                  {n.sublabel && <span className="fig-sub">{n.sublabel}</span>}
                </div>
                {showArrow && (
                  <div className="fig-arrow" aria-hidden="true">
                    {edge?.label && <span className="fig-edge-label">{edge.label}</span>}
                    <span>{figure.kind === 'cycle' && idx === nodes.length - 1 ? '↺' : '→'}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {figure.caption && (
        <figcaption className="fig-caption">{figure.caption}</figcaption>
      )}
    </figure>
  );
}
