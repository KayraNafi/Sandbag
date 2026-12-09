import Svg, { G, Path } from 'react-native-svg';
import { colors } from '@/theme';

// Same exact geometry as assets/logo.svg, drawn with evenodd cutouts instead of <Mask id="cuts">
// so multiple logos on screen (and web PNG export) never collide on a shared SVG mask ID.
const BAG_BODY = [
  // Left rounded end cap (x: 110..244)
  'M244 356H230A120 120 0 0 0 110 476V608A120 120 0 0 0 230 728H244Z',
  // Center body (x: 262..762) with the three slanted stripe cutouts
  'M262 356H762V728H262Z',
  'M386 437L462 437L402 647L326 647Z',
  'M504 437L580 437L520 647L444 647Z',
  'M622 437L698 437L638 647L562 647Z',
  // Right rounded end cap (x: 780..914)
  'M780 356H794A120 120 0 0 1 914 476V608A120 120 0 0 1 794 728H780Z',
].join(' ');

/** Same drawing as assets/logo.svg: a training sandbag, handles up. */
export function Logo({ size = 96, color = colors.volt }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024" accessibilityLabel="Sandbag logo">
      {/* Rotated about its centre in SVG's own terms: an origin prop becomes an invalid DOM attribute on the web. */}
      <G transform="rotate(-9 512 512)">
        <Path d="M300 372C300 262 440 262 440 372" fill="none" stroke={color} strokeWidth={40} />
        <Path d="M584 372C584 262 724 262 724 372" fill="none" stroke={color} strokeWidth={40} />
        <Path d={BAG_BODY} fill={color} fillRule="evenodd" clipRule="evenodd" />
      </G>
    </Svg>
  );
}

