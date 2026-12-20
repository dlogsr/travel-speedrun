import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {COLORS, FONTS, SAFE} from './theme';


const useEnter = (delay: number, damping = 16) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  return spring({frame: frame - delay, fps, config: {damping}});
};

export const FadeOut: React.FC<{at: number; children: React.ReactNode}> = ({at, children}) => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [at, at + 12], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  return <AbsoluteFill style={{opacity}}>{children}</AbsoluteFill>;
};

export const TextBlock: React.FC<{
  kicker: string;
  title: string;
  caption?: string;
  chip?: string;
  top?: number;
  titleSize?: number;
}> = ({
  kicker,
  title,
  titleSize,
  caption,
  chip,
  top = SAFE.top + 20,
}) => {
  const k = useEnter(0);
  const t = useEnter(5);
  const c = useEnter(14);
  const rise = (p: number) => ({opacity: p, transform: `translateY(${(1 - p) * 40}px)`});
  return (
    <div style={{position: 'absolute', top, left: 72, right: 72, color: COLORS.text, fontFamily: FONTS.sans}}>
      <div style={{display: 'flex', alignItems: 'center', gap: 20, ...rise(k)}}>
        <span style={{color: COLORS.accent, fontWeight: 700, fontSize: 32, letterSpacing: 6}}>{kicker}</span>
        {chip && (
          <span
            style={{
              fontSize: 26,
              fontWeight: 700,
              padding: '6px 16px',
              borderRadius: 999,
              background: 'rgba(255,255,255,0.1)',
              color: COLORS.text,
            }}
          >
            {chip}
          </span>
        )}
      </div>
      <div
        style={{
          fontWeight: 900,
          fontSize: titleSize ?? (title.length > 14 ? 92 : 116),
          lineHeight: 1,
          letterSpacing: -3,
          marginTop: 14,
          textShadow: '0 4px 30px rgba(0,0,0,0.5)',
          ...rise(t),
        }}
      >
        {title}
      </div>
      {caption && (
        <div
          style={{
            fontFamily: FONTS.serif,
            fontStyle: 'italic',
            fontSize: 50,
            lineHeight: 1.15,
            marginTop: 18,
            color: COLORS.text,
            textShadow: '0 2px 20px rgba(0,0,0,0.6)',
            ...rise(c),
          }}
        >
          {caption}
        </div>
      )}
    </div>
  );
};
