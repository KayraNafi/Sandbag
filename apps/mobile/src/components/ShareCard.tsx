import { addDays, mondayOf } from '@sandbag/shared';
import { forwardRef, useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Animated, Image, PanResponder, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import type { CardData, CardStat } from '@/domain/card';
import { fitSize, formatDate, formatMonth } from '@/domain/format';
import { colors, fonts, space } from '@/theme';
import { Avatar } from './Avatar';
import { BodyMap } from './BodyMap';
import { Icon } from './icons';
import { Logo } from './Logo';
import { feel } from './motion';

export const CARD_LOOKS = ['photo', 'podium', 'calendar', 'pace', 'bib', 'receipt', 'volt', 'body', 'sticker', 'grid'] as const;
export type CardLook = (typeof CARD_LOOKS)[number];
type TileLook = Exclude<CardLook, 'grid'>;

export const PHOTO_STYLES = ['calendar', 'poster', 'frame', 'tape', 'receipt', 'bib', 'clean'] as const;
export type PhotoStyle = (typeof PHOTO_STYLES)[number];
export const PHOTO_STYLE_LABELS: Record<PhotoStyle, string> = {
  calendar: 'Calendar',
  poster: 'Poster',
  frame: 'Frame',
  tape: 'Tape',
  receipt: 'Mini receipt',
  bib: 'Mini bib',
  clean: 'Clean',
};

export const photoStylesFor = (data: CardData, calendarOnly = false): PhotoStyle[] => {
  if (calendarOnly) {
    return data.calendar ? ['calendar', 'poster', 'frame', 'clean'] : ['poster', 'frame', 'clean'];
  }
  return PHOTO_STYLES.filter((style) => {
    if (style === 'calendar') return Boolean(data.calendar);
    if (style === 'bib') return Boolean(data.activity);
    return true;
  });
};

export type FeaturedPick = number | 'top3' | 'none';

export interface PhotoOptions {
  style: PhotoStyle;
  featured: FeaturedPick;
  showStamp: boolean;
  showBody: boolean;
  showAvatar: boolean;
  showTitle: boolean;
  showNote: boolean;
  /** Custom line typed by the user; when empty, falls back to the session's verdict note or quip. */
  customNote: string;
  darkScrim: boolean;
  /** Optional custom selection of lift indices for list cards (Receipt / Volt); empty means auto top 5, 'none' hides lifts. */
  pickedLines?: number[] | 'none';
}

function resolvedNote(data: CardData, options: Pick<PhotoOptions, 'showNote' | 'customNote'>): string | null {
  if (!options.showNote) return null;
  const typed = options.customNote.trim();
  if (typed) return typed;
  return data.verdict?.note ?? data.quip ?? null;
}

/** Which lift lines to list on Receipt and Volt cards, respecting any custom picks or 'none'. */
function listedLines(data: CardData, options: Pick<PhotoOptions, 'pickedLines'>, limit = 5): { shown: { name: string; value: string }[]; more: number; hidden: boolean } {
  if (options.pickedLines === 'none') return { shown: [], more: 0, hidden: true };
  const picked = options.pickedLines?.filter((i) => i >= 0 && i < data.lines.length) ?? [];
  if (picked.length > 0) {
    const shown = picked.slice(0, limit).map((i) => data.lines[i]!);
    return { shown, more: Math.max(0, data.lines.length - shown.length), hidden: false };
  }
  const shown = data.lines.slice(0, limit);
  return { shown, more: Math.max(0, data.lines.length - shown.length), hidden: false };
}

/** Which lift line(s) to highlight on the Photo card, respecting the user's pick. */
function selectedLines(data: CardData, featured: FeaturedPick): { name: string; value: string }[] {
  if (!data.lines.length || featured === 'none') return [];
  const lead = data.featuredIndex ?? 0;
  if (featured === 'top3') {
    const picked = [data.lines[lead], ...data.lines.filter((_, i) => i !== lead)].filter((item): item is { name: string; value: string } => Boolean(item));
    return picked.slice(0, 3);
  }
  const chosen = data.lines[featured] ?? data.lines[lead] ?? data.lines[0];
  return chosen ? [chosen] : [];
}

export const CARD_LOOK_LABELS: Record<CardLook, string> = {
  photo: 'Photo',
  podium: 'Podium',
  calendar: 'Calendar',
  pace: 'Track',
  bib: 'Bib',
  receipt: 'Receipt',
  volt: 'Volt',
  body: 'Body',
  sticker: 'Sticker',
  grid: 'Grid',
};

/** The looks a card can take. Rankings get only Podium; lifts get the muscle map; runs & walks get Track/Trail and Bib; periods get Calendar. */
export const looksFor = (data: CardData): CardLook[] => {
  if (data.rankings) return ['podium'];
  return CARD_LOOKS.filter((look) => {
    if (look === 'podium') return false;
    if (look === 'calendar') return Boolean(data.calendar);
    if (look === 'body') return Boolean(data.load && Object.keys(data.load).length > 0);
    if (look === 'pace' || look === 'bib') return Boolean(data.activity);
    return true;
  });
};

/** What goes in the grid: every full look. Not the bare sticker, which is the photo's numbers again without the photo. */
const gridTiles = (data: CardData): TileLook[] => looksFor(data).filter((look): look is TileLook => look !== 'grid' && look !== 'sticker');

/** Looks that are your photo, or have it in them, so they need one before they're worth saving. */
export const needsPhoto = (look: CardLook) => look === 'photo';

/** Where the numbers sit on the photo: how far from their corner, and which size. */
export interface StickerPlace { x: number; y: number; size: number }
export const START_PLACE: StickerPlace = { x: 0, y: 0, size: 1 };

/** Position and zoom of the user's photo inside the card frame. */
export interface PhotoTransform { x: number; y: number; scale: number }
export const START_PHOTO: PhotoTransform = { x: 0, y: 0, scale: 1 };

/** Story shape, so a card goes straight into whatever people post to. */
export const CARD_WIDTH = 288;
export const CARD_HEIGHT = 512;
const GRID_TILES = 4;
const GRID_GAP = 6;
/** Two across with a gap around each, still story-shaped, so a tile is each look drawn smaller. */
const TILE_SCALE = (CARD_WIDTH - GRID_GAP * 3) / 2 / CARD_WIDTH;
const STICKER_SIZES = [0.85, 1, 1.15];
const STICKER_WIDTH = 240;
const STICKER_HEIGHT = 210;
const STICKER_MARGIN = space.md;
/** Less than this far and a touch on the sticker was a tap, not a drag. */
const TAP_DISTANCE = 6;

const headlineText = (data: CardData) => `${data.headline.value} ${data.headline.label.split(' ')[0]}`;
const verdictColor = (tone: 'volt' | 'warn' | 'danger') =>
  tone === 'danger' ? colors.danger : tone === 'warn' ? colors.warn : colors.volt;

function Stat({ stat, ink, soft }: { stat: CardStat; ink: string; soft: string }) {
  return (
    <View>
      <Text style={[styles.statValue, { color: ink }]}>{stat.value}</Text>
      <Text style={[styles.statLabel, { color: soft }]}>{stat.label}</Text>
    </View>
  );
}

/** The logo and the name, in the look's own ink. The bag fills about half its box, so it's drawn bigger than the type. */
function Mark({ color, size = 20, style }: { color: string; size?: number; style?: StyleProp<TextStyle> }) {
  return (
    <View style={styles.markRow}>
      <View style={{ marginVertical: -size * 0.45 }}><Logo size={size * 1.9} color={color} /></View>
      <Text style={[styles.mark, { color, fontSize: size, lineHeight: size * 1.2 }, style]}>SANDBAG</Text>
    </View>
  );
}

const shortFactLabel = (label: string) => (label === 'KM ON FOOT' ? 'KM' : label);

/** Clean floating numbers for the bare sticker and 'clean' photo overlay. */
function StatSticker({ data, options, standalone = false }: { data: CardData; options?: PhotoOptions; standalone?: boolean }) {
  const facts = data.facts.map((fact) => `${fact.value} ${shortFactLabel(fact.label)}`).join(' · ');
  const headline = headlineText(data);
  const showBody = options ? options.showBody : true;
  const showStamp = options ? options.showStamp : true;
  const showAvatar = options ? options.showAvatar : true;
  const showTitle = options ? options.showTitle : true;
  const pill = standalone && Boolean(options?.darkScrim);
  const picks = options ? selectedLines(data, options.featured) : [];
  const note = standalone && options ? resolvedNote(data, options) : null;
  const accent = data.verdict ? verdictColor(data.verdict.tone) : colors.volt;

  if (standalone) {
    const heroSize = fitSize(46, headline.length, CARD_WIDTH - space.lg * 3);
    return (
      <View style={[styles.stickerCard, pill && styles.stickerPill]}>
        {showBody && data.load ? (
          <View style={styles.stickerBodyCenter}>
            <BodyMap size={76} margins={0} levels={data.load} />
          </View>
        ) : null}
        <View style={styles.stickerBrandRow}>
          <Mark color={colors.volt} size={17} style={styles.shadow} />
          {showAvatar && data.author ? <Avatar user={data.author} size={20} /> : null}
        </View>
        {showTitle ? (
          <Text numberOfLines={1} style={[styles.stickerTitle, styles.shadow]}>{data.title.toUpperCase()}</Text>
        ) : null}
        <Text
          numberOfLines={1}
          style={[styles.stickerNumber, styles.stickerCenterText, styles.shadow, { fontSize: heroSize, lineHeight: Math.round(heroSize * 1.12) }]}
        >
          {headline}
        </Text>
        {facts ? (
          <Text style={[styles.stickerFacts, styles.stickerCenterText, styles.shadow]}>{facts}</Text>
        ) : null}
        {picks.length > 0 ? (
          <View style={styles.stickerLifts}>
            {picks.slice(0, 3).map((line) => (
              <Text key={line.name} numberOfLines={1} style={[styles.stickerLift, styles.stickerCenterText, styles.shadow]}>
                {line.name} · {line.value}
              </Text>
            ))}
          </View>
        ) : null}
        {showStamp && data.verdict ? (
          <View style={[styles.stickerStampBox, { borderColor: accent }]}>
            <Text numberOfLines={1} style={[styles.stickerStampText, { color: accent }]}>{data.verdict.stamp}</Text>
          </View>
        ) : showStamp && data.bests[0] ? (
          <Text numberOfLines={1} style={[styles.stickerBest, styles.stickerCenterText, styles.shadow]}>
            NEW BEST: {data.bests[0].toUpperCase()}
          </Text>
        ) : null}
        {note ? (
          <Text numberOfLines={2} style={[styles.stickerNote, styles.stickerCenterText, styles.shadow]}>{note}</Text>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.sticker}>
      {showBody && data.load ? <View style={styles.stickerBody}><BodyMap size={54} margins={0} levels={data.load} /></View> : null}
      <Mark color={colors.volt} size={17} style={styles.shadow} />
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.stickerNumber, styles.shadow, { fontSize: fitSize(36, headline.length, 190) }]}>{headline}</Text>
      {facts ? <Text style={[styles.stickerFacts, styles.shadow]}>{facts}</Text> : null}
      {picks.slice(0, 3).map((line) => (
        <Text key={line.name} numberOfLines={1} style={[styles.stickerLift, styles.shadow]}>{line.name} · {line.value}</Text>
      ))}
      {showStamp && data.verdict ? (
        <Text numberOfLines={1} style={[styles.stickerBest, styles.shadow, data.verdict.tone === 'danger' && { color: colors.danger }]}>
          {data.verdict.stamp}
        </Text>
      ) : showStamp && data.bests[0] ? (
        <Text numberOfLines={1} style={[styles.stickerBest, styles.shadow]}>NEW BEST: {data.bests[0].toUpperCase()}</Text>
      ) : null}
    </View>
  );
}

/** Mini thermal receipt pinned right on top of your photo. */
function MiniReceiptSticker({ data, options }: { data: CardData; options: PhotoOptions }) {
  const picks = selectedLines(data, options.featured);
  const rows = picks.length ? picks : data.lines.slice(0, 3);
  const teeth = Array.from({ length: 14 }, (_, at) => `L${(at + 0.5) * 14} 6L${(at + 1) * 14} 0`).join('');
  return (
    <View style={styles.miniReceiptWrap}>
      <View style={styles.miniReceipt}>
        <View style={styles.topRow}>
          <Mark color={colors.paperInk} size={14} />
          <Text style={styles.miniReceiptSmall}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
        {options.showStamp && data.verdict ? (
          <View style={styles.miniReceiptStamp}>
            <Text numberOfLines={1} style={styles.miniReceiptStampText}>{data.verdict.stamp}</Text>
          </View>
        ) : null}
        <View style={styles.miniRule} />
        {options.showTitle ? <Text numberOfLines={1} style={styles.miniReceiptTitle}>{data.title.toUpperCase()}</Text> : null}
        {rows.length ? rows.map((line) => (
          <View key={line.name} style={styles.row}>
            <Text numberOfLines={1} style={styles.miniReceiptText}>{line.name.toUpperCase()}</Text>
            <Text style={styles.miniReceiptVal}>{line.value}</Text>
          </View>
        )) : data.facts.map((fact) => (
          <View key={fact.label} style={styles.row}>
            <Text style={styles.miniReceiptText}>{fact.label}</Text>
            <Text style={styles.miniReceiptVal}>{fact.value}</Text>
          </View>
        ))}
        <View style={styles.miniRule} />
        <View style={styles.row}>
          <Text style={styles.miniReceiptText}>EXCUSES</Text>
          <Text style={styles.miniReceiptVal}>0</Text>
        </View>
        <View style={styles.miniReceiptTotal}>
          <Text style={styles.miniReceiptTotalText}>TOTAL</Text>
          <Text numberOfLines={1} style={styles.miniReceiptTotalText}>{headlineText(data)}</Text>
        </View>
      </View>
      <Svg width={196} height={6} viewBox="0 0 196 6">
        <Path d={`M0 0${teeth}Z`} fill={colors.paper} />
      </Svg>
    </View>
  );
}

/** Mini 4-pin Race/Walk Bib pinned right on top of your run or walk photo. */
function MiniBibSticker({ data, options }: { data: CardData; options: PhotoOptions }) {
  const walk = data.activity === 'walk';
  const pin = <View style={styles.miniBibPin} />;
  return (
    <View style={styles.miniBibWrap}>
      <View style={styles.miniBibHead}>
        {pin}
        <Mark color={colors.voltInk} size={13} />
        {pin}
      </View>
      <View style={styles.miniBibBody}>
        <Text style={styles.miniBibSub}>{walk ? 'WALK BIB' : 'RUN BIB'} · {formatDate(data.date).toUpperCase()}</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit style={styles.miniBibNum}>{headlineText(data)}</Text>
        {options.showStamp && data.verdict ? (
          <View style={styles.miniReceiptStamp}>
            <Text numberOfLines={1} style={styles.miniReceiptStampText}>{data.verdict.stamp}</Text>
          </View>
        ) : null}
        <View style={styles.miniBibSplits}>
          {data.facts.map((fact) => (
            <View key={fact.label} style={styles.miniBibBox}>
              <Text style={styles.miniBibVal}>{fact.value}</Text>
              <Text style={styles.miniBibLbl}>{fact.label}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

/** User photo layer that can be dragged to reframe and zoomed via `transform.scale`. */
function MovablePhoto({ uri, transform, onTransform }: {
  uri: string;
  transform: PhotoTransform;
  onTransform?: (next: PhotoTransform) => void;
}) {
  const spot = useRef(new Animated.ValueXY({ x: transform.x, y: transform.y })).current;
  const resting = useRef({ x: transform.x, y: transform.y });
  const scaleRef = useRef(transform.scale);
  scaleRef.current = transform.scale;
  const onTransformRef = useRef(onTransform);
  onTransformRef.current = onTransform;

  useEffect(() => {
    resting.current = { x: transform.x, y: transform.y };
    spot.setValue(resting.current);
  }, [transform.x, transform.y, spot]);

  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dx) > 2 || Math.abs(gesture.dy) > 2,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_, gesture) => spot.setValue({ x: resting.current.x + gesture.dx, y: resting.current.y + gesture.dy }),
    onPanResponderRelease: (_, gesture) => {
      const limitX = CARD_WIDTH * scaleRef.current * 0.6;
      const limitY = CARD_HEIGHT * scaleRef.current * 0.6;
      resting.current = {
        x: Math.max(-limitX, Math.min(limitX, resting.current.x + gesture.dx)),
        y: Math.max(-limitY, Math.min(limitY, resting.current.y + gesture.dy)),
      };
      spot.setValue(resting.current);
      onTransformRef.current?.({ ...resting.current, scale: scaleRef.current });
    },
  })).current;

  return (
    <Animated.View
      {...(onTransform ? pan.panHandlers : {})}
      accessibilityLabel={onTransform ? 'Your photo. Drag to reposition.' : undefined}
      style={[StyleSheet.absoluteFill, { transform: [...spot.getTranslateTransform(), { scale: transform.scale }] }]}
    >
      <Image source={{ uri }} resizeMode="cover" style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

/** Drag an overlay block anywhere inside the card. Optionally tap to cycle size. */
function MovableOverlay({ place, resizable = true, fullWidth = false, onPlace, children }: {
  place: StickerPlace;
  resizable?: boolean;
  fullWidth?: boolean;
  onPlace?: (place: StickerPlace) => void;
  children: ReactNode;
}) {
  const spot = useRef(new Animated.ValueXY({ x: place.x, y: place.y })).current;
  const resting = useRef({ x: place.x, y: place.y });
  const sizeAt = place.size;
  const sizeRef = useRef(sizeAt);
  sizeRef.current = sizeAt;
  const resizableRef = useRef(resizable);
  resizableRef.current = resizable;
  const fullWidthRef = useRef(fullWidth);
  fullWidthRef.current = fullWidth;
  const placeRef = useRef(onPlace);
  placeRef.current = onPlace;

  useEffect(() => {
    resting.current = { x: place.x, y: place.y };
    spot.setValue(resting.current);
  }, [place.x, place.y, spot]);

  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dx) > 2 || Math.abs(gesture.dy) > 2,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_, gesture) => spot.setValue({
      x: fullWidthRef.current ? 0 : resting.current.x + gesture.dx,
      y: resting.current.y + gesture.dy,
    }),
    onPanResponderRelease: (_, gesture) => {
      if (Math.abs(gesture.dx) < TAP_DISTANCE && Math.abs(gesture.dy) < TAP_DISTANCE) {
        if (resizableRef.current) {
          feel.tap();
          spot.setValue(resting.current);
          placeRef.current?.({ ...resting.current, size: (sizeRef.current + 1) % STICKER_SIZES.length });
        }
        return;
      }
      const scale = resizableRef.current ? (STICKER_SIZES[sizeRef.current] ?? 1) : 1;
      const roomX = fullWidthRef.current ? 0 : Math.max(0, CARD_WIDTH - STICKER_MARGIN * 2 - 120 * scale);
      const roomY = CARD_HEIGHT - 120;
      resting.current = {
        x: fullWidthRef.current ? 0 : Math.max(-STICKER_MARGIN, Math.min(roomX, resting.current.x + gesture.dx)),
        y: Math.min(STICKER_MARGIN, Math.max(-roomY, resting.current.y + gesture.dy)),
      };
      spot.setValue(resting.current);
      placeRef.current?.({ ...resting.current, size: sizeRef.current });
    },
  })).current;

  const scale = resizable ? (STICKER_SIZES[sizeAt] ?? 1) : 1;
  return (
    <Animated.View
      {...(onPlace ? pan.panHandlers : {})}
      accessibilityLabel={onPlace ? (resizable ? 'Overlay. Drag to move, tap to resize.' : 'Overlay. Drag up or down to move.') : undefined}
      style={[
        fullWidth ? styles.overlayFullSpot : styles.stickerSpot,
        { transform: [...spot.getTranslateTransform(), { scale }] },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** Drag it where the photo has room. Tap it to change its size. Without onPlace it just sits where it was put. */
function MovableSticker({ data, place, photoOptions, onPlace }: {
  data: CardData;
  place: StickerPlace;
  photoOptions: PhotoOptions;
  onPlace?: (place: StickerPlace) => void;
}) {
  return (
    <MovableOverlay place={place} resizable onPlace={onPlace}>
      {photoOptions.style === 'receipt' ? (
        <MiniReceiptSticker data={data} options={photoOptions} />
      ) : photoOptions.style === 'bib' ? (
        <MiniBibSticker data={data} options={photoOptions} />
      ) : (
        <StatSticker data={data} options={photoOptions} />
      )}
    </MovableOverlay>
  );
}

/** Editorial poster overlay pinned cleanly over a dark gradient scrim; drag the stats block up or down! */
function PhotoPosterOverlay({ data, options, place, onPlace }: {
  data: CardData;
  options: PhotoOptions;
  place: StickerPlace;
  onPlace?: (place: StickerPlace) => void;
}) {
  const stampColor = data.verdict ? verdictColor(data.verdict.tone) : colors.volt;
  const picks = selectedLines(data, options.featured);
  const fallbackFacts = data.facts.map((fact) => `${fact.value} ${fact.label}`).join(' · ');
  const headline = headlineText(data);
  const km = data.distanceKm ?? 0;
  const ratio = Math.max(0.2, Math.min(1, km / (data.activity === 'walk' ? 8 : 10)));
  const bottomOpacity = options.darkScrim ? '0.96' : '0.86';
  const midStop = options.darkScrim ? '0.32' : '0.46';
  const note = resolvedNote(data, options);
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Svg pointerEvents="none" width={CARD_WIDTH} height={CARD_HEIGHT} viewBox={`0 0 ${CARD_WIDTH} ${CARD_HEIGHT}`} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={`scrim-${options.darkScrim ? 'd' : 'n'}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000000" stopOpacity="0.7" />
            <Stop offset="0.24" stopColor="#000000" stopOpacity="0" />
            <Stop offset={midStop} stopColor="#000000" stopOpacity="0" />
            <Stop offset="1" stopColor="#000000" stopOpacity={bottomOpacity} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={CARD_WIDTH} height={CARD_HEIGHT} fill={`url(#scrim-${options.darkScrim ? 'd' : 'n'})`} />
      </Svg>
      <View pointerEvents="none" style={[styles.topRow, styles.posterTopBar]}>
        <Mark color={colors.volt} size={18} style={styles.shadow} />
        <View style={styles.authorMeta}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={22} /> : null}
          <Text style={[styles.posterDate, styles.shadow]}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
      </View>
      <MovableOverlay place={place} resizable={false} fullWidth onPlace={onPlace}>
        <View style={styles.posterBottom}>
          <View style={styles.posterArtRow}>
            {options.showBody && data.load && Object.keys(data.load).length ? <BodyMap size={48} margins={0} levels={data.load} /> : null}
            {data.activity === 'walk' ? (
              <Svg width={72} height={36} viewBox="0 0 72 36">
                <Path d="M5 28 C 20 6, 34 30, 48 12 C 56 4, 62 20, 67 8" stroke="rgba(255,255,255,0.28)" strokeWidth={3} strokeDasharray="4 4" fill="none" strokeLinecap="round" />
                <Path d="M5 28 C 20 6, 34 30, 48 12 C 56 4, 62 20, 67 8" stroke={colors.volt} strokeWidth={3} strokeDasharray={`${Math.round(86 * ratio)} 96`} fill="none" strokeLinecap="round" />
                <Circle cx={5} cy={28} r={3} fill={colors.volt} />
              </Svg>
            ) : data.activity === 'run' ? (
              <Svg width={72} height={34} viewBox="0 0 72 34">
                <Rect x={4} y={4} width={64} height={26} rx={13} stroke="rgba(255,255,255,0.28)" strokeWidth={2.5} fill="none" />
                <Rect x={4} y={4} width={64} height={26} rx={13} stroke={colors.volt} strokeWidth={3} strokeDasharray={`${Math.round(156 * ratio)} 180`} fill="none" strokeLinecap="round" />
              </Svg>
            ) : null}
            {options.showStamp && data.verdict ? (
              <View style={[styles.posterStamp, { borderColor: stampColor }]}>
                <Text numberOfLines={1} style={[styles.posterStampText, { color: stampColor }]}>{data.verdict.stamp}</Text>
              </View>
            ) : null}
          </View>
          {options.showTitle ? <Text numberOfLines={1} style={[styles.posterTitle, styles.shadow]}>{data.title.toUpperCase()}</Text> : null}
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.posterNumber, styles.shadow, { fontSize: fitSize(44, headline.length, 200) }]}>
            {headline}
          </Text>
          {picks.length ? (
            <View style={styles.posterLifts}>
              {picks.map((line) => (
                <View key={line.name} style={styles.row}>
                  <Text numberOfLines={1} style={[styles.posterLiftName, styles.shadow]}>{line.name}</Text>
                  <Text style={[styles.posterLiftVal, styles.shadow]}>{line.value}</Text>
                </View>
              ))}
            </View>
          ) : fallbackFacts ? (
            <Text numberOfLines={1} style={[styles.posterSub, styles.shadow]}>{fallbackFacts}</Text>
          ) : null}
          {note ? <Text numberOfLines={2} style={[styles.posterQuip, styles.shadow]}>{note}</Text> : null}
        </View>
      </MovableOverlay>
    </View>
  );
}

/** Bold Sandbag volt tape strip across your photo — drag up or down to position! */
function PhotoTapeOverlay({ data, options, place, onPlace }: {
  data: CardData;
  options: PhotoOptions;
  place: StickerPlace;
  onPlace?: (place: StickerPlace) => void;
}) {
  const picks = selectedLines(data, options.featured);
  const facts = data.facts.map((fact) => `${fact.value} ${fact.label}`).join(' · ');
  const headline = headlineText(data);
  const note = resolvedNote(data, options);
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <View pointerEvents="none" style={[styles.topRow, styles.tapeTop]}>
        <Mark color={colors.volt} size={17} style={styles.shadow} />
        <View style={styles.authorMeta}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={20} /> : null}
          <Text style={[styles.posterDate, styles.shadow]}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
      </View>
      <MovableOverlay place={place} resizable={false} fullWidth onPlace={onPlace}>
        <View style={styles.tapeStack}>
          {options.showBody && data.load && Object.keys(data.load).length ? (
            <View style={styles.tapeBody}><BodyMap size={44} margins={0} levels={data.load} /></View>
          ) : null}
          <View style={styles.tapeBand}>
            {options.showTitle || (options.showStamp && data.verdict) ? (
              <View style={styles.topRow}>
                <Text numberOfLines={1} style={styles.tapeBandTitle}>{options.showTitle ? data.title.toUpperCase() : ''}</Text>
                {options.showStamp && data.verdict ? (
                  <Text numberOfLines={1} style={styles.tapeBandStamp}>{data.verdict.stamp}</Text>
                ) : null}
              </View>
            ) : null}
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tapeBandNumber, { fontSize: fitSize(40, headline.length, 210) }]}>
              {headline}
            </Text>
            {facts ? <Text numberOfLines={1} style={styles.tapeBandFacts}>{facts}</Text> : null}
          </View>
          {picks.length || note ? (
            <View style={styles.tapeSubBox}>
              {picks.map((line) => (
                <View key={line.name} style={styles.row}>
                  <Text numberOfLines={1} style={styles.tapeSubName}>{line.name}</Text>
                  <Text style={styles.tapeSubVal}>{line.value}</Text>
                </View>
              ))}
              {note ? <Text numberOfLines={1} style={styles.posterQuip}>{note}</Text> : null}
            </View>
          ) : null}
        </View>
      </MovableOverlay>
    </View>
  );
}

/** Magazine / Polaroid border around your photo so stats always read cleanly even on bright backgrounds. */
function PhotoFrameLook({ data, photo, photoTransform, options, onPick, onPhotoTransform }: {
  data: CardData;
  photo: string | null;
  photoTransform: PhotoTransform;
  options: PhotoOptions;
  onPick?: () => void;
  onPhotoTransform?: (next: PhotoTransform) => void;
}) {
  const picks = selectedLines(data, options.featured);
  const stampColor = data.verdict ? verdictColor(data.verdict.tone) : colors.volt;
  const headline = headlineText(data);
  const note = resolvedNote(data, options);
  return (
    <View style={[styles.card, styles.frameCard]}>
      <View style={styles.frameTopBar}>
        <Mark color={colors.voltInk} size={17} />
        <View style={styles.authorMeta}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={20} /> : null}
          <Text style={styles.voltSmall}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
      </View>
      <View style={styles.frameWindow}>
        {photo ? (
          <MovablePhoto uri={photo} transform={photoTransform} onTransform={onPhotoTransform} />
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel="Add your photo" onPress={onPick} style={styles.frameEmpty}>
            <Icon name="plus" size={34} color={colors.volt} />
            <Text style={styles.frameEmptyText}>ADD YOUR PHOTO</Text>
          </Pressable>
        )}
        {options.showBody && data.load && Object.keys(data.load).length ? (
          <View pointerEvents="none" style={styles.frameBodyCorner}>
            <BodyMap size={38} margins={0} levels={data.load} />
          </View>
        ) : null}
      </View>
      <View style={styles.frameBottom}>
        {options.showTitle || (options.showStamp && data.verdict) ? (
          <View style={styles.topRow}>
            <Text numberOfLines={1} style={styles.frameTitle}>{options.showTitle ? data.title.toUpperCase() : ''}</Text>
            {options.showStamp && data.verdict ? (
              <View style={[styles.posterStamp, { borderColor: stampColor }]}>
                <Text numberOfLines={1} style={[styles.posterStampText, { color: stampColor }]}>{data.verdict.stamp}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
        <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.frameNumber, { fontSize: fitSize(38, headline.length, 210) }]}>
          {headline}
        </Text>
        {picks.length ? (
          <View style={styles.posterLifts}>
            {picks.slice(0, 2).map((line) => (
              <View key={line.name} style={styles.row}>
                <Text numberOfLines={1} style={styles.posterLiftName}>{line.name}</Text>
                <Text style={styles.posterLiftVal}>{line.value}</Text>
              </View>
            ))}
          </View>
        ) : data.facts.length ? (
          <Text numberOfLines={1} style={styles.posterSub}>{data.facts.map((f) => `${f.value} ${f.label}`).join(' · ')}</Text>
        ) : null}
        {note ? <Text numberOfLines={1} style={styles.posterQuip}>{note}</Text> : null}
      </View>
    </View>
  );
}

/** Your photo with the numbers on it — the hero look. */
function PhotoLook({ data, photo, photoTransform, photoOptions, onPick, onPhotoTransform, place, onPlace }: {
  data: CardData;
  photo: string | null;
  photoTransform: PhotoTransform;
  photoOptions: PhotoOptions;
  onPick?: () => void;
  onPhotoTransform?: (next: PhotoTransform) => void;
  place: StickerPlace;
  onPlace?: (place: StickerPlace) => void;
}) {
  if (photoOptions.style === 'frame') {
    return (
      <PhotoFrameLook
        data={data}
        photo={photo}
        photoTransform={photoTransform}
        options={photoOptions}
        onPick={onPick}
        onPhotoTransform={onPhotoTransform}
      />
    );
  }
  return (
    <View style={[styles.card, styles.photoCard]}>
      {photo ? (
        <MovablePhoto uri={photo} transform={photoTransform} onTransform={onPhotoTransform} />
      ) : (
        <Pressable accessibilityRole="button" accessibilityLabel="Add your photo" onPress={onPick} style={styles.photoEmpty}>
          <View style={[styles.viewfinder, { borderColor: colors.volt }]}>
            <Icon name="plus" size={38} color={colors.volt} />
            <Text style={styles.photoEmptyText}>ADD YOUR PHOTO</Text>
            <Text style={styles.photoEmptySub}>
              {data.activity === 'walk' ? 'Post-walk selfie or view' : data.activity === 'run' ? 'Sweaty selfie or route shot' : 'Mirror check or gym shot'}
            </Text>
          </View>
        </Pressable>
      )}
      {photoOptions.style === 'calendar' && data.calendar ? (
        <PhotoCalendarOverlay data={data} options={photoOptions} place={place} onPlace={onPlace} />
      ) : photoOptions.style === 'poster' ? (
        <PhotoPosterOverlay data={data} options={photoOptions} place={place} onPlace={onPlace} />
      ) : photoOptions.style === 'tape' ? (
        <PhotoTapeOverlay data={data} options={photoOptions} place={place} onPlace={onPlace} />
      ) : (
        <MovableSticker data={data} place={place} photoOptions={photoOptions} onPlace={onPlace} />
      )}
    </View>
  );
}

/** Dedicated Run & Walk card in Sandbag brand colors: track oval for runs, winding trail for walks. */
function PaceLook({ data, options }: { data: CardData; options: PhotoOptions }) {
  const walk = data.activity === 'walk';
  const km = data.distanceKm ?? 0;
  const ratio = Math.max(0.18, Math.min(1, km / (walk ? 8 : 10)));
  const laps = km > 0 ? Math.round((km / 0.4) * 10) / 10 : 0;
  const note = resolvedNote(data, options);
  return (
    <View style={[styles.card, styles.paceCard]}>
      <View style={styles.topRow}>
        <Mark color={colors.volt} />
        <View style={styles.authorMeta}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={22} /> : null}
          <Text style={styles.bodyDate}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
      </View>
      <View style={styles.paceHeader}>
        <Text style={styles.paceKind}>{walk ? 'ON FOOT · WALK' : 'TRACK · RUN'}</Text>
        {options.showStamp && data.verdict ? (
          <View style={[styles.verdictBadge, { borderColor: colors.volt }]}>
            <Text numberOfLines={1} style={[styles.verdictBadgeText, { color: colors.volt }]}>{data.verdict.stamp}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.paceHero}>
        <Text numberOfLines={1} style={[styles.paceBig, { color: colors.ink, fontSize: fitSize(76, data.headline.value.length, CARD_WIDTH - space.lg * 2) }]}>
          {data.headline.value}
        </Text>
        <Text style={styles.paceUnit}>{data.headline.label}</Text>
      </View>

      <View style={styles.paceArt}>
        {walk ? (
          <Svg width={CARD_WIDTH - space.lg * 2} height={74} viewBox="0 0 252 74">
            <Path d="M12 56 C 58 14, 112 64, 158 26 C 188 2, 218 42, 240 18" stroke={colors.line} strokeWidth={5} strokeDasharray="8 6" fill="none" strokeLinecap="round" />
            <Path d="M12 56 C 58 14, 112 64, 158 26 C 188 2, 218 42, 240 18" stroke={colors.volt} strokeWidth={5} strokeDasharray={`${Math.round(280 * ratio)} 300`} fill="none" strokeLinecap="round" />
            <Circle cx={12} cy={56} r={5} fill={colors.volt} />
            <Circle cx={240} cy={18} r={5} fill={colors.volt} opacity={ratio >= 0.95 ? 1 : 0.35} />
          </Svg>
        ) : (
          <Svg width={CARD_WIDTH - space.lg * 2} height={82} viewBox="0 0 252 82">
            <Rect x={8} y={8} width={236} height={66} rx={33} stroke={colors.line} strokeWidth={3} fill="none" />
            <Rect x={17} y={17} width={218} height={48} rx={24} stroke={colors.line} strokeWidth={2} strokeDasharray="5 5" fill="none" />
            <Rect x={8} y={8} width={236} height={66} rx={33} stroke={colors.volt} strokeWidth={4} strokeDasharray={`${Math.round(520 * ratio)} 600`} fill="none" strokeLinecap="round" />
          </Svg>
        )}
        <Text style={styles.paceMeta}>
          {walk
            ? `~${Math.round(km * 1300).toLocaleString('en-US')} STEPS · ${data.receiptExtras?.[0]?.value ?? ''}`
            : `${laps} TRACK LAPS · ${data.receiptExtras?.[0]?.value ?? ''}`}
        </Text>
      </View>

      {note ? <Text numberOfLines={2} style={styles.bodyNote}>{note}</Text> : null}

      <View style={styles.paceStats}>
        {data.facts.map((stat) => (
          <View key={stat.label} style={styles.flex}>
            <Text style={styles.paceStatVal}>{stat.value}</Text>
            <Text style={styles.paceStatLbl}>{stat.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Authentic 4-pin race/walk bib in pure Sandbag volt + paper + dark ink. */
function BibLook({ data, options }: { data: CardData; options: PhotoOptions }) {
  const walk = data.activity === 'walk';
  const pin = <View style={styles.bibPin} />;
  const note = resolvedNote(data, options);
  return (
    <View style={[styles.card, styles.bibCard]}>
      <View style={styles.bibHeader}>
        {pin}
        <Mark color={colors.voltInk} size={22} />
        {pin}
      </View>
      <View style={styles.bibBody}>
        <View style={styles.bibMetaRow}>
          <Text style={styles.bibDivision}>{walk ? 'OFFICIAL WALK BIB' : 'OFFICIAL RUN BIB'}</Text>
          <Text style={styles.bibDivision}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
        <View style={styles.bibNumberBox}>
          <Text numberOfLines={1} style={[styles.bibNumber, { fontSize: fitSize(82, data.headline.value.length, CARD_WIDTH - space.lg * 2) }]}>
            {data.headline.value}
          </Text>
          <Text style={styles.bibUnit}>{data.headline.label}</Text>
        </View>
        {options.showStamp && data.verdict ? (
          <View style={styles.bibStamp}>
            <Text numberOfLines={1} style={styles.bibStampText}>{data.verdict.stamp}</Text>
          </View>
        ) : null}
        <View style={styles.bibRule} />
        <View style={styles.bibRunner}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={30} /> : null}
          <View style={styles.flex}>
            <Text numberOfLines={1} style={styles.bibName}>{(data.author?.displayName ?? 'FINISHER').toUpperCase()}</Text>
            {note ? <Text numberOfLines={1} style={styles.bibNote}>{note}</Text> : null}
          </View>
        </View>
        <View style={styles.bibSplits}>
          {data.facts.map((fact) => (
            <View key={fact.label} style={styles.bibSplitBox}>
              <Text style={styles.bibSplitVal}>{fact.value}</Text>
              <Text style={styles.bibSplitLbl}>{fact.label}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={styles.bibFooter}>
        {pin}
        <Text style={styles.bibFooterText}>{data.receiptFooter ?? 'NO EXCUSES.'}</Text>
        {pin}
      </View>
    </View>
  );
}

const PODIUM_SLOTS = [1, 0, 2];
const PODIUM_BAR_H = [110, 80, 56];

/** Shareable Crew Podium & Rankings card in pure Sandbag brand colors. */
function PodiumLook({ data, options }: { data: CardData; options: PhotoOptions }) {
  const { rows, myId } = data.rankings!;
  const order = rows[1]?.rank === 1 ? [0, 1, 2] : PODIUM_SLOTS;
  const rest = rows.slice(3, 7);
  const accent = data.verdict ? verdictColor(data.verdict.tone) : colors.volt;
  const titleSize = fitSize(28, data.title.length, CARD_WIDTH - space.lg * 2);
  const note = resolvedNote(data, options);
  return (
    <View style={[styles.card, styles.bodyCard]}>
      <View style={styles.topRow}>
        <Mark color={colors.volt} />
        <Text style={styles.bodyDate}>{formatDate(data.date).toUpperCase()}</Text>
      </View>
      {options.showTitle ? (
        <Text
          numberOfLines={2}
          adjustsFontSizeToFit
          style={[styles.podTitle, { fontSize: titleSize, lineHeight: Math.round(titleSize * 1.15) }]}
        >
          {data.title.toUpperCase()}
        </Text>
      ) : null}
      {options.showStamp && data.verdict ? (
        <View style={[styles.verdictBadge, { borderColor: accent }]}>
          <Text numberOfLines={1} style={[styles.verdictBadgeText, { color: accent }]}>{data.verdict.stamp}</Text>
        </View>
      ) : null}

      <View style={styles.podStage}>
        {order.map((slot) => {
          const row = rows[slot];
          if (!row) return <View key={slot} style={styles.podStep} />;
          const tier = Math.min(2, row.rank - 1);
          const first = tier === 0;
          return (
            <View key={row.user.id} style={styles.podStep}>
              <Avatar user={row.user} size={first ? 50 : 38} />
              <Text numberOfLines={1} style={[styles.podName, row.user.id === myId && { color: colors.volt }]}>{row.user.displayName}</Text>
              {row.wearingSandbag ? <Text style={styles.podBag}>SANDBAG</Text> : null}
              <View style={[styles.podBlock, { height: PODIUM_BAR_H[tier]! }, first && styles.podBlockFirst]}>
                <Text style={[styles.podScore, first && styles.podScoreFirst]}>{row.score}</Text>
                <Text style={[styles.podRank, first && styles.podRankFirst]}>#{row.rank}</Text>
              </View>
            </View>
          );
        })}
      </View>

      {rest.length ? (
        <View style={styles.podRest}>
          {rest.map((row) => {
            const mine = row.user.id === myId;
            return (
              <View key={row.user.id} style={styles.podRow}>
                <Text style={[styles.podRowRank, mine && { color: colors.volt }]}>{row.rank}</Text>
                <Avatar user={row.user} size={20} />
                <Text numberOfLines={1} style={[styles.podRowName, mine && { color: colors.volt }]}>{row.user.displayName}</Text>
                {row.wearingSandbag ? <Text style={styles.podBag}>SANDBAG</Text> : null}
                <Text style={[styles.podRowScore, mine && { color: colors.volt }]}>{row.score}</Text>
              </View>
            );
          })}
        </View>
      ) : null}
      {note ? <Text numberOfLines={2} style={styles.bodyNote}>{note}</Text> : null}
    </View>
  );
}

const CAL_DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** Reusable 8-week dot grid or numbered month calendar grid. */
function CalendarGrid({ cal, compact = false }: { cal: NonNullable<CardData['calendar']>; compact?: boolean }) {
  const trained = new Set(cal.dates);
  if (cal.mode === 'month' && cal.month) {
    const [year, month] = cal.month.split('-').map(Number) as [number, number];
    const first = new Date(year, month - 1, 1);
    const totalDays = new Date(year, month, 0).getDate();
    const leadEmpty = (first.getDay() + 6) % 7;
    const cells: (number | null)[] = [
      ...Array.from({ length: leadEmpty }, () => null),
      ...Array.from({ length: totalDays }, (_, i) => i + 1),
    ];
    while (cells.length % 7 !== 0) cells.push(null);
    const weeks = Array.from({ length: cells.length / 7 }, (_, r) => cells.slice(r * 7, r * 7 + 7));
    const monthLabel = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }).toUpperCase();
    return (
      <View style={compact ? styles.calGridCompact : styles.calGrid}>
        {!compact ? (
          <View style={styles.calMetaRow}>
            <Text style={styles.calMetaLeft}>{monthLabel}</Text>
            <Text style={styles.calMetaRight}>{trained.size} {trained.size === 1 ? 'DAY' : 'DAYS'}</Text>
          </View>
        ) : null}
        <View style={styles.calRow}>
          {CAL_DAYS.map((d, i) => <Text key={i} style={styles.calHead}>{d}</Text>)}
        </View>
        {weeks.map((row, r) => (
          <View key={r} style={styles.calRow}>
            {row.map((day, c) => {
              if (!day) return <View key={c} style={compact ? styles.calCellCompact : styles.calCellMonth} />;
              const iso = `${cal.month}-${String(day).padStart(2, '0')}`;
              const hit = trained.has(iso);
              const future = iso > cal.endDate;
              return (
                <View key={c} style={compact ? styles.calCellCompact : styles.calCellMonth}>
                  <View style={[compact ? styles.calDayCompact : styles.calDay, hit && styles.calDayLit, future && styles.calFuture]}>
                    <Text style={[compact ? styles.calDayNumCompact : styles.calDayNum, hit && styles.calDayNumLit]}>{day}</Text>
                  </View>
                </View>
              );
            })}
          </View>
        ))}
      </View>
    );
  }
  const thisMonday = mondayOf(cal.endDate);
  const ROWS = 8;
  const goal = cal.goal ?? 3;
  const windowStart = addDays(thisMonday, -7 * (ROWS - 1));
  const hitInWindow = cal.dates.filter((iso) => iso >= windowStart && iso <= cal.endDate).length;
  return (
    <View style={compact ? styles.calGridCompact : styles.calGrid}>
      {!compact ? (
        <View style={styles.calMetaRow}>
          <Text style={styles.calMetaLeft}>8-WEEK LOG</Text>
          <Text style={styles.calMetaRight}>
            {cal.streak && cal.streak > 1 ? `${cal.streak} WK STREAK` : `${hitInWindow} ${hitInWindow === 1 ? 'DAY' : 'DAYS'}`}
          </Text>
        </View>
      ) : null}
      <View style={styles.calRow}>
        <View style={styles.calLblCol} />
        {CAL_DAYS.map((d, i) => <Text key={i} style={styles.calHead}>{d}</Text>)}
        <View style={styles.calCntCol} />
      </View>
      {Array.from({ length: ROWS }, (_, row) => {
        const mon = addDays(thisMonday, -7 * (ROWS - 1 - row));
        const days = CAL_DAYS.map((_, d) => addDays(mon, d));
        const count = days.filter((iso) => trained.has(iso)).length;
        const isCurrent = row === ROWS - 1;
        const hitGoal = count >= goal;
        return (
          <View key={mon} style={[styles.calRow, !compact && isCurrent && styles.calNowRow]}>
            <Text style={styles.calLblCol}>{isCurrent ? 'NOW' : ''}</Text>
            {days.map((iso) => {
              const hit = trained.has(iso);
              const future = iso > cal.endDate;
              return (
                <View key={iso} style={compact ? styles.calCellCompact : styles.calCell}>
                  <View style={[compact ? styles.calDotCompact : styles.calDot, hit && styles.calDayLit, hit && !compact && styles.calDotGlow, future && styles.calFuture]} />
                </View>
              );
            })}
            <Text style={[styles.calCntCol, count === 0 && styles.calCntZero, hitGoal && styles.calCntHit]}>{count}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** Calendar grid floating over your photo in a frosted dark Sandbag panel — drag up or down! */
function PhotoCalendarOverlay({ data, options, place, onPlace }: {
  data: CardData;
  options: PhotoOptions;
  place: StickerPlace;
  onPlace?: (place: StickerPlace) => void;
}) {
  const cal = data.calendar!;
  const accent = data.verdict ? verdictColor(data.verdict.tone) : colors.volt;
  const bottomOpacity = options.darkScrim ? '0.92' : '0.78';
  const note = resolvedNote(data, options);
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Svg pointerEvents="none" width={CARD_WIDTH} height={CARD_HEIGHT} viewBox={`0 0 ${CARD_WIDTH} ${CARD_HEIGHT}`} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={`calscrim-${options.darkScrim ? 'd' : 'n'}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000000" stopOpacity="0.68" />
            <Stop offset="0.22" stopColor="#000000" stopOpacity="0" />
            <Stop offset="0.45" stopColor="#000000" stopOpacity="0" />
            <Stop offset="1" stopColor="#000000" stopOpacity={bottomOpacity} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={CARD_WIDTH} height={CARD_HEIGHT} fill={`url(#calscrim-${options.darkScrim ? 'd' : 'n'})`} />
      </Svg>
      <View pointerEvents="none" style={[styles.topRow, styles.posterTopBar]}>
        <Mark color={colors.volt} size={18} style={styles.shadow} />
        <View style={styles.authorMeta}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={22} /> : null}
          <Text style={[styles.posterDate, styles.shadow]}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
      </View>
      <MovableOverlay place={place} resizable={false} fullWidth onPlace={onPlace}>
        <View style={styles.photoCalWrap}>
          <View style={styles.photoCalPanel}>
            {options.showTitle || (options.showStamp && data.verdict) ? (
              <View style={styles.photoCalHeader}>
                {options.showTitle ? (
                  <Text
                    numberOfLines={1}
                    style={[styles.photoCalTitle, { fontSize: fitSize(18, data.title.length, CARD_WIDTH - space.lg * 2 - space.md * 2) }]}
                  >
                    {data.title.toUpperCase()}
                  </Text>
                ) : null}
                {options.showStamp && data.verdict ? (
                  <View style={[styles.posterStamp, { borderColor: accent }]}>
                    <Text numberOfLines={1} style={[styles.posterStampText, { color: accent }]}>{data.verdict.stamp}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            <CalendarGrid cal={cal} compact />
            <View style={styles.photoCalStats}>
              <Text style={styles.photoCalStatVal}>{headlineText(data)}</Text>
              {data.facts.slice(0, 2).map((fact) => (
                <Text key={fact.label} style={styles.photoCalStatSub}>{fact.value} {fact.label}</Text>
              ))}
            </View>
            {note ? <Text numberOfLines={1} style={styles.posterQuip}>{note}</Text> : null}
          </View>
        </View>
      </MovableOverlay>
    </View>
  );
}

/** Calendar / consistency card: 8-week volt dot grid for weeks, or a numbered month calendar for Wrapped. */
function CalendarLook({ data, options }: { data: CardData; options: PhotoOptions }) {
  const cal = data.calendar!;
  const accent = data.verdict ? verdictColor(data.verdict.tone) : colors.volt;
  const note = resolvedNote(data, options);
  const showHeaderRow = options.showTitle || (options.showStamp && Boolean(data.verdict));
  const stats = [data.headline, ...data.facts.slice(0, 2)];
  const titleSize = fitSize(28, data.title.length, CARD_WIDTH - space.lg * 2);
  return (
    <View style={[styles.card, styles.calCard]}>
      <View style={styles.topRow}>
        <Mark color={colors.volt} />
        <View style={styles.authorMeta}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={22} /> : null}
          <Text style={styles.bodyDate}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
      </View>
      {showHeaderRow ? (
        <View style={styles.calHeaderRow}>
          {options.showTitle ? (
            <Text numberOfLines={1} style={[styles.calTitle, { fontSize: titleSize, lineHeight: Math.round(titleSize * 1.15) }]}>
              {data.title.toUpperCase()}
            </Text>
          ) : null}
          {options.showStamp && data.verdict ? (
            <View style={[styles.calStamp, { borderColor: accent }]}>
              <Text numberOfLines={1} style={[styles.calStampText, { color: accent }]}>{data.verdict.stamp}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={styles.calBox}><CalendarGrid cal={cal} /></View>
      {note ? <Text numberOfLines={2} style={styles.calNote}>{note}</Text> : null}
      <View style={styles.calStats}>
        {stats.map((stat, idx) => (
          <Stat key={stat.label} stat={stat} ink={idx === 0 ? colors.volt : colors.ink} soft={colors.ink3} />
        ))}
      </View>
    </View>
  );
}

/** The muscles worked, lit up: nobody else's session looks quite like this one. */
function BodyLook({ data, options }: { data: CardData; options: PhotoOptions }) {
  const accent = data.verdict ? verdictColor(data.verdict.tone) : colors.volt;
  const note = resolvedNote(data, options);
  const allStats = [data.headline, ...data.facts];
  return (
    <View style={[styles.card, styles.bodyCard]}>
      <View style={styles.topRow}>
        <Mark color={colors.volt} />
        <View style={styles.authorMeta}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={22} /> : null}
          <Text style={styles.bodyDate}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
      </View>
      {options.showTitle ? <Text numberOfLines={2} style={styles.bodyTitle}>{data.title.toUpperCase()}</Text> : null}
      {options.showStamp && data.verdict ? (
        <View style={[styles.verdictBadge, { borderColor: accent }]}>
          <Text numberOfLines={1} style={[styles.verdictBadgeText, { color: accent }]}>{data.verdict.stamp}</Text>
        </View>
      ) : null}
      <View style={styles.bodyArt}><BodyMap size={108} margins={0} levels={data.load ?? {}} /></View>
      {note ? <Text numberOfLines={2} style={styles.bodyNote}>{note}</Text> : null}
      {!note && data.bests.length ? <Text numberOfLines={1} style={styles.bodyBest}>NEW BEST: {data.bests.join(', ').toUpperCase()}</Text> : null}
      {allStats.length > 3 ? (
        <View style={styles.bodyStatsStack}>
          <Stat stat={data.headline} ink={colors.volt} soft={colors.ink3} />
          <View style={styles.bodySubStats}>
            {data.facts.slice(0, 3).map((stat) => <Stat key={stat.label} stat={stat} ink={colors.ink} soft={colors.ink3} />)}
          </View>
        </View>
      ) : (
        <View style={styles.calStats}>
          {allStats.map((stat, idx) => <Stat key={stat.label} stat={stat} ink={idx === 0 ? colors.volt : colors.ink} soft={colors.ink3} />)}
        </View>
      )}
    </View>
  );
}

/** All type, all volt. The number is the picture. */
function VoltLook({ data, options }: { data: CardData; options: PhotoOptions }) {
  const isFoot = Boolean(data.activity);
  const { shown, more, hidden } = listedLines(data, options, 5);
  const note = options.showNote ? (options.customNote.trim() || data.quip || data.verdict?.note || null) : null;
  return (
    <View style={[styles.card, styles.voltCard]}>
      <View style={styles.topRow}>
        <Mark color={colors.voltInk} />
        <View style={styles.authorMeta}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={22} /> : null}
          <Text style={styles.voltSmall}>{formatDate(data.date).toUpperCase()}</Text>
        </View>
      </View>
      <View style={styles.voltMiddle}>
        {options.showStamp && data.verdict ? (
          <View style={styles.voltStamp}>
            <Text numberOfLines={1} style={styles.voltStampText}>{data.verdict.stamp}</Text>
          </View>
        ) : null}
        <Text numberOfLines={1} style={[styles.voltNumber, { fontSize: fitSize(68, data.headline.value.length, CARD_WIDTH - space.lg * 2) }]}>{data.headline.value}</Text>
        <Text style={styles.voltUnit}>{data.headline.label}</Text>
        {note ? <Text numberOfLines={2} style={styles.voltLine}>{note}</Text> : null}
      </View>
      {!isFoot && data.facts.length > 0 ? (
        <View style={styles.voltFactsRow}>
          {data.facts.slice(0, 3).map((fact) => (
            <View key={fact.label}>
              <Text style={styles.voltFactVal}>{fact.value}</Text>
              <Text style={styles.voltSmall}>{fact.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {isFoot ? (
        <View style={styles.voltSplitGrid}>
          {data.facts.map((fact) => (
            <View key={fact.label} style={styles.flex}>
              <Text style={styles.voltSplitVal}>{fact.value}</Text>
              <Text style={styles.voltSmall}>{fact.label}</Text>
            </View>
          ))}
        </View>
      ) : !hidden || options.showTitle ? (
        <View style={styles.voltLines}>
          {options.showTitle ? <Text numberOfLines={1} style={styles.voltTitle}>{data.title.toUpperCase()}</Text> : null}
          {shown.map((line) => (
            <View key={line.name} style={styles.row}>
              <Text numberOfLines={1} style={styles.voltLineName}>{line.name}</Text>
              <Text style={styles.voltLineValue}>{line.value}</Text>
            </View>
          ))}
          {more > 0 ? <Text style={styles.voltSmall}>AND {more} MORE</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

function Barcode({ seed, compact = false }: { seed: string; compact?: boolean }) {
  const count = compact ? 22 : 34;
  const height = compact ? 16 : 24;
  const bars = Array.from({ length: count }, (_, at) => ((seed.charCodeAt(at % seed.length) + at) % 3) + 1);
  return (
    <View style={styles.barcode}>
      {bars.map((width, at) => <View key={at} style={{ width, height, marginRight: 1 + (at % 2), backgroundColor: colors.paperInk }} />)}
    </View>
  );
}

/** Proof of purchase. The joke only works because every number on it is true. */
function ReceiptLook({ data, seed, options }: { data: CardData; seed: string; options: PhotoOptions }) {
  const { shown, more, hidden } = listedLines(data, options, 5);
  const extras = (data.receiptExtras ?? []).slice(0, 2);
  const teeth = Array.from({ length: 19 }, (_, at) => `L${(at + 0.5) * 16} 10L${(at + 1) * 16} 0`).join('');
  const total = headlineText(data);
  const footer = options.showNote ? (options.customNote.trim().toUpperCase() || data.receiptFooter || 'THANK YOU FOR NOT SANDBAGGING.') : null;
  return (
    <View style={styles.flex}>
      <View style={styles.receipt}>
        <View style={styles.receiptMark}><Mark color={colors.paperInk} size={30} /></View>
        <View style={styles.receiptSubRow}>
          {options.showAvatar && data.author ? <Avatar user={data.author} size={18} /> : null}
          <Text style={styles.receiptSmall}>
            {options.showAvatar && data.author ? `${data.author.displayName.toUpperCase()} · ` : ''}{formatDate(data.date).toUpperCase()}
          </Text>
        </View>
        {options.showStamp && data.verdict ? (
          <View style={styles.receiptStamp}>
            <Text numberOfLines={1} style={styles.receiptStampText}>{data.verdict.stamp}</Text>
          </View>
        ) : null}
        <View style={styles.rule} />
        {options.showTitle ? <Text numberOfLines={1} style={styles.receiptTitle}>{data.title.toUpperCase()}</Text> : null}
        {hidden ? null : shown.length ? shown.map((line) => (
          <View key={line.name} style={styles.row}>
            <Text numberOfLines={1} style={styles.receiptText}>{line.name.toUpperCase()}</Text>
            <Text style={styles.receiptValue}>{line.value}</Text>
          </View>
        )) : data.facts.map((fact) => (
          <View key={fact.label} style={styles.row}>
            <Text style={styles.receiptText}>{fact.label}</Text>
            <Text style={styles.receiptValue}>{fact.value}</Text>
          </View>
        ))}
        {more > 0 ? <Text style={styles.receiptSmall}>AND {more} MORE</Text> : null}
        {!hidden ? <View style={styles.rule} /> : null}
        {shown.length || hidden ? data.facts.slice(0, 2).map((fact) => (
          <View key={fact.label} style={styles.row}>
            <Text style={styles.receiptText}>{fact.label}</Text>
            <Text style={styles.receiptValue}>{fact.value}</Text>
          </View>
        )) : null}
        {extras.map((extra) => (
          <View key={extra.label} style={styles.row}>
            <Text style={styles.receiptText}>{extra.label}</Text>
            <Text numberOfLines={1} style={styles.receiptValue}>{extra.value}</Text>
          </View>
        ))}
        <View style={styles.row}>
          <Text style={styles.receiptText}>EXCUSES</Text>
          <Text style={styles.receiptValue}>0</Text>
        </View>
        <View style={styles.receiptTotal}>
          <Text style={styles.receiptTotalLabel}>TOTAL</Text>
          <Text numberOfLines={1} style={[styles.receiptTotalValue, { fontSize: fitSize(26, total.length, CARD_WIDTH - 110) }]}>{total}</Text>
        </View>
        <View style={styles.receiptEnd}>
          <Barcode seed={seed} />
          {footer ? <Text numberOfLines={1} style={styles.receiptSmall}>{footer}</Text> : null}
        </View>
      </View>
      <Svg width={CARD_WIDTH} height={10} viewBox={`0 0 ${CARD_WIDTH} 10`}>
        <Path d={`M0 0${teeth}Z`} fill={colors.paper} />
      </Svg>
    </View>
  );
}

interface LookProps {
  data: CardData;
  seed: string;
  photo: string | null;
  photoTransform: PhotoTransform;
  photoOptions: PhotoOptions;
  place: StickerPlace;
}

function Look({ look, data, seed, photo, photoTransform, photoOptions, place, onPickPhoto, onPhotoTransform, onPlace }: LookProps & {
  look: TileLook;
  onPickPhoto?: () => void;
  onPhotoTransform?: (next: PhotoTransform) => void;
  onPlace?: (place: StickerPlace) => void;
}) {
  if (look === 'photo') {
    return (
      <PhotoLook
        data={data}
        photo={photo}
        photoTransform={photoTransform}
        photoOptions={photoOptions}
        onPick={onPickPhoto}
        onPhotoTransform={onPhotoTransform}
        place={place}
        onPlace={onPlace}
      />
    );
  }
  if (look === 'podium') return <PodiumLook data={data} options={photoOptions} />;
  if (look === 'calendar') return <CalendarLook data={data} options={photoOptions} />;
  if (look === 'pace') return <PaceLook data={data} options={photoOptions} />;
  if (look === 'bib') return <BibLook data={data} options={photoOptions} />;
  if (look === 'body') return <BodyLook data={data} options={photoOptions} />;
  if (look === 'volt') return <VoltLook data={data} options={photoOptions} />;
  if (look === 'receipt') return <ReceiptLook data={data} seed={seed} options={photoOptions} />;
  return <View style={styles.stickerAlone}><StatSticker data={data} options={photoOptions} standalone /></View>;
}

/** True 2×2 Instagram-story layout grid: 4 distinct visual tiles (Photo/Muscles, Calendar/Muscles, Paper Lifts, Volt Hero) with zero repetition. */
function GridLook({ data, seed, photo, photoOptions, onPickPhoto }: LookProps & { onPickPhoto: () => void }) {
  const accent = data.verdict ? verdictColor(data.verdict.tone) : colors.volt;
  const note = resolvedNote(data, photoOptions);
  const { shown, more } = listedLines(data, photoOptions, 3);
  const heroSize = fitSize(38, data.headline.value.length, 118);
  const hasCalendar = Boolean(data.calendar);
  const hasBody = Boolean(photoOptions.showBody && data.load && Object.keys(data.load).length > 0);
  const isFoot = Boolean(data.activity);
  const extras = (data.receiptExtras ?? []).slice(0, 2);
  const calDays = data.calendar
    ? new Set(data.calendar.mode === 'month' && data.calendar.month
      ? data.calendar.dates.filter((d) => d.startsWith(data.calendar!.month!))
      : data.calendar.dates).size
    : 0;

  return (
    <View style={[styles.card, styles.gridCard]}>
      {/* Row 1: Top-Left (Photo or Muscles) + Top-Right (Calendar or Muscles/Extras) */}
      <View style={styles.gridRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={photo ? 'Change photo' : 'Add photo'}
          onPress={onPickPhoto}
          style={[styles.gridTile, styles.gridDarkTile, photo && styles.gridPhotoTile]}
        >
          {photo ? (
            <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : hasBody ? (
            <View style={styles.gridBodyTile}>
              <Text style={styles.gridMiniLabel}>MUSCLES</Text>
              <View style={styles.gridBodyCenter}>
                <BodyMap size={56} margins={0} levels={data.load!} />
              </View>
            </View>
          ) : (
            <View style={styles.gridCenterTile}>
              <Text style={styles.gridPlus}>+</Text>
              <Text style={styles.gridMiniLabel}>ADD PHOTO</Text>
            </View>
          )}
        </Pressable>

        <View style={[styles.gridTile, styles.gridDarkTile, styles.gridCalTile]}>
          {hasCalendar ? (
            <View style={styles.gridCalInner}>
              <View style={styles.gridCalHead}>
                <Text numberOfLines={1} style={styles.gridMiniLabel}>
                  {data.calendar!.mode === 'month' && data.calendar!.month
                    ? formatMonth(`${data.calendar!.month}-01`).split(' ')[0]!.toUpperCase()
                    : 'CONSISTENCY'}
                </Text>
                <Text style={styles.gridCalDays}>{calDays}D</Text>
              </View>
              <View style={styles.gridCalWrap}>
                <CalendarGrid cal={data.calendar!} compact />
              </View>
            </View>
          ) : photo && hasBody ? (
            <View style={styles.gridBodyTile}>
              <Text style={styles.gridMiniLabel}>MUSCLES</Text>
              <View style={styles.gridBodyCenter}>
                <BodyMap size={56} margins={0} levels={data.load!} />
              </View>
            </View>
          ) : (
            <View style={styles.gridFactsTile}>
              <Text style={styles.gridMiniLabel}>{isFoot ? (data.activity === 'walk' ? 'WALK' : 'RUN') : 'STATS'}</Text>
              <View style={styles.gridFactsList}>
                {data.facts.slice(0, 3).map((fact) => (
                  <View key={fact.label}>
                    <Text style={styles.gridFactBig}>{fact.value}</Text>
                    <Text style={styles.gridFactSub}>{shortFactLabel(fact.label)}</Text>
                  </View>
                ))}
                {!data.facts.length && extras.map((extra) => (
                  <View key={extra.label}>
                    <Text numberOfLines={1} style={styles.gridFactBig}>{extra.value}</Text>
                    <Text style={styles.gridFactSub}>{extra.label}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </View>
      </View>

      {/* Row 2: Bottom-Left (Paper Receipt Lifts) + Bottom-Right (Volt Hero) */}
      <View style={styles.gridRow}>
        <View style={[styles.gridTile, styles.gridPaperTile]}>
          <View style={styles.gridPaperTop}>
            {photoOptions.showTitle ? (
              <Text numberOfLines={1} style={styles.gridPaperTitle}>{data.title.toUpperCase()}</Text>
            ) : null}
            <View style={styles.gridPaperRule} />
          </View>
          <View style={styles.gridPaperList}>
            {shown.length > 0 ? shown.map((line) => (
              <View key={line.name} style={styles.gridPaperItem}>
                <Text numberOfLines={1} style={styles.gridPaperName}>{line.name.toUpperCase()}</Text>
                <Text numberOfLines={1} style={styles.gridPaperVal}>{line.value}</Text>
              </View>
            )) : extras.map((extra) => (
              <View key={extra.label} style={styles.gridPaperItem}>
                <Text numberOfLines={1} style={styles.gridPaperName}>{extra.label}</Text>
                <Text numberOfLines={1} style={styles.gridPaperVal}>{extra.value}</Text>
              </View>
            ))}
            {more > 0 ? <Text style={styles.gridPaperMore}>+{more} MORE</Text> : null}
          </View>
          <View style={styles.gridPaperFoot}>
            <Barcode seed={seed} compact />
            {note ? <Text numberOfLines={2} style={styles.gridPaperNote}>{note}</Text> : null}
          </View>
        </View>

        <View style={[styles.gridTile, styles.gridVoltTile]}>
          <View style={styles.gridVoltTop}>
            <Mark color={colors.voltInk} size={13} />
            {photoOptions.showAvatar && data.author ? <Avatar user={data.author} size={18} /> : null}
          </View>
          <View style={styles.gridVoltHero}>
            <Text numberOfLines={1} style={[styles.gridVoltNum, { fontSize: heroSize, lineHeight: Math.round(heroSize * 1.05) }]}>
              {data.headline.value}
            </Text>
            <Text style={styles.gridVoltLbl}>{data.headline.label}</Text>
            {photoOptions.showStamp && data.verdict ? (
              <View style={[styles.gridVoltStamp, data.verdict.tone === 'danger' && { borderColor: accent }]}>
                <Text numberOfLines={1} style={styles.gridVoltStampText}>{data.verdict.stamp}</Text>
              </View>
            ) : null}
          </View>
          {data.facts.length > 0 ? (
            <View style={styles.gridVoltFacts}>
              {data.facts.slice(0, 3).map((fact) => (
                <Text key={fact.label} numberOfLines={1} style={styles.gridVoltFactLine}>
                  {fact.value} {shortFactLabel(fact.label)}
                </Text>
              ))}
            </View>
          ) : (
            <Text style={styles.gridVoltDate}>{formatDate(data.date).toUpperCase()}</Text>
          )}
        </View>
      </View>
    </View>
  );
}

/** A session or a run as something worth posting. Forwarded so the exact view can be saved as an image. */
export const ShareCard = forwardRef<ComponentRef<typeof View>, LookProps & {
  look: CardLook;
  onPickPhoto: () => void;
  onPhotoTransform?: (next: PhotoTransform) => void;
  onPlace?: (place: StickerPlace) => void;
}>(
  function ShareCard({ look, data, seed, photo, photoTransform, photoOptions, place, onPickPhoto, onPhotoTransform, onPlace }, ref) {
    const shown = { data, seed, photo, photoTransform, photoOptions, place };
    return (
      <View ref={ref} collapsable={false} style={[styles.frame, look !== 'sticker' && styles.frameFilled]}>
        {/* The grid's tiles are pictures of the looks: only an empty photo opens anything, and nothing moves. */}
        {look === 'grid' ? <GridLook {...shown} onPickPhoto={onPickPhoto} /> : <Look look={look} {...shown} onPickPhoto={onPickPhoto} onPhotoTransform={onPhotoTransform} onPlace={onPlace} />}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  frame: { width: CARD_WIDTH, height: CARD_HEIGHT },
  frameFilled: { backgroundColor: colors.bg },
  card: { flex: 1, padding: space.lg, overflow: 'hidden' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  markRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  mark: { fontFamily: fonts.display },
  shadow: { textShadowColor: colors.photoShade, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  statValue: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34 },
  statLabel: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 1 },

  photoCard: { padding: 0, backgroundColor: '#161912' },
  photoEmpty: { flex: 1, alignItems: 'center', justifyContent: 'flex-start', paddingTop: 68, paddingHorizontal: space.lg },
  viewfinder: { width: '100%', paddingVertical: space.xl, paddingHorizontal: space.md, borderRadius: 14, borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', gap: space.xs, backgroundColor: 'rgba(212, 255, 58, 0.05)' },
  photoEmptyText: { fontFamily: fonts.display, fontSize: 26, lineHeight: 30, color: colors.volt },
  photoEmptySub: { fontFamily: fonts.body, fontSize: 13, color: colors.ink2, textAlign: 'center' },

  posterTopBar: { position: 'absolute', top: space.lg, left: space.lg, right: space.lg },
  posterDate: { fontFamily: fonts.label, fontSize: 12, letterSpacing: 1, color: colors.onPhoto },
  posterBottom: { gap: 3, paddingHorizontal: space.lg, paddingBottom: space.lg },
  overlayFullSpot: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  posterArtRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: space.sm, marginBottom: 2 },
  posterStamp: { flexShrink: 1, paddingHorizontal: space.sm, paddingVertical: 1, borderWidth: 2, borderRadius: 4, backgroundColor: 'rgba(11, 12, 9, 0.72)' },
  posterStampText: { fontFamily: fonts.display, fontSize: 12, lineHeight: 16, letterSpacing: 0.6 },
  posterTitle: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1.2, color: colors.ink2 },
  posterNumber: { fontFamily: fonts.display, fontSize: 44, lineHeight: 48, color: colors.onPhoto, fontVariant: ['tabular-nums'] },
  posterSub: { fontFamily: fonts.bodyStrong, fontSize: 13, color: colors.onPhoto },
  posterLifts: { gap: 2, marginTop: 2 },
  posterLiftName: { flex: 1, fontFamily: fonts.bodyStrong, fontSize: 13, color: colors.onPhoto },
  posterLiftVal: { fontFamily: fonts.label, fontSize: 13, color: colors.volt, fontVariant: ['tabular-nums'] },
  posterQuip: { marginTop: 1, fontFamily: fonts.body, fontSize: 12, lineHeight: 16, color: colors.ink2 },

  tapeTop: { position: 'absolute', top: 0, left: 0, right: 0, padding: space.lg },
  tapeStack: { paddingBottom: space.lg, gap: space.xs },
  tapeBody: { paddingHorizontal: space.lg },
  tapeBand: { paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: colors.volt, gap: 2 },
  tapeBandTitle: { flex: 1, fontFamily: fonts.label, fontSize: 12, letterSpacing: 1.4, color: colors.voltInk },
  tapeBandStamp: { fontFamily: fonts.display, fontSize: 12, lineHeight: 16, color: colors.voltInk, letterSpacing: 0.6 },
  tapeBandNumber: { fontFamily: fonts.display, fontSize: 40, lineHeight: 44, color: colors.voltInk, fontVariant: ['tabular-nums'] },
  tapeBandFacts: { fontFamily: fonts.label, fontSize: 12, letterSpacing: 1, color: colors.voltInk },
  tapeSubBox: { marginHorizontal: space.lg, paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: 6, backgroundColor: 'rgba(11, 12, 9, 0.86)', borderWidth: 1, borderColor: colors.line, gap: 2 },
  tapeSubName: { flex: 1, fontFamily: fonts.bodyStrong, fontSize: 12, color: colors.ink },
  tapeSubVal: { fontFamily: fonts.label, fontSize: 12, color: colors.volt, fontVariant: ['tabular-nums'] },

  frameCard: { padding: 0, backgroundColor: colors.bg },
  frameTopBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md, paddingVertical: space.sm, backgroundColor: colors.volt },
  frameWindow: { flex: 1, margin: space.sm, borderRadius: 10, overflow: 'hidden', backgroundColor: '#161912', borderWidth: 1, borderColor: colors.line },
  frameEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.xs },
  frameEmptyText: { fontFamily: fonts.display, fontSize: 22, color: colors.volt },
  frameBodyCorner: { position: 'absolute', right: space.xs, bottom: space.xs, padding: 4, borderRadius: 8, backgroundColor: 'rgba(11, 12, 9, 0.72)' },
  frameBottom: { paddingHorizontal: space.md, paddingBottom: space.md, gap: 3 },
  frameTitle: { flex: 1, fontFamily: fonts.label, fontSize: 12, letterSpacing: 1.2, color: colors.ink3 },
  frameNumber: { fontFamily: fonts.display, fontSize: 38, lineHeight: 42, color: colors.volt, fontVariant: ['tabular-nums'] },

  miniBibWrap: { width: 186, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.paper, shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 8, shadowOffset: { width: 0, height: 4 } },
  miniBibHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.sm, paddingVertical: 5, backgroundColor: colors.volt },
  miniBibPin: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.bg },
  miniBibBody: { padding: space.sm, gap: 4, alignItems: 'center' },
  miniBibSub: { fontFamily: fonts.label, fontSize: 9, letterSpacing: 1, color: colors.paperInk },
  miniBibNum: { fontFamily: fonts.display, fontSize: 32, lineHeight: 36, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  miniBibSplits: { flexDirection: 'row', gap: 6, alignSelf: 'stretch', marginTop: 2 },
  miniBibBox: { flex: 1, paddingVertical: 3, borderWidth: 1, borderColor: colors.paperInk, borderRadius: 4, alignItems: 'center' },
  miniBibVal: { fontFamily: fonts.display, fontSize: 14, lineHeight: 16, color: colors.paperInk },
  miniBibLbl: { fontFamily: fonts.label, fontSize: 8, letterSpacing: 0.6, color: colors.paperInk },

  miniReceiptWrap: { width: 196, shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 8, shadowOffset: { width: 0, height: 4 } },
  miniReceipt: { padding: space.sm, gap: 3, backgroundColor: colors.paper, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  miniReceiptSmall: { fontFamily: fonts.label, fontSize: 9, letterSpacing: 0.8, color: colors.paperInk },
  miniReceiptStamp: { alignSelf: 'center', paddingHorizontal: 5, paddingVertical: 1, borderWidth: 1.5, borderColor: colors.paperInk, borderRadius: 3, transform: [{ rotate: '-2deg' }] },
  miniReceiptStampText: { fontFamily: fonts.display, fontSize: 11, lineHeight: 14, color: colors.paperInk },
  miniRule: { marginVertical: 2, borderTopWidth: 1, borderStyle: 'dashed', borderColor: colors.paperInk },
  miniReceiptTitle: { fontFamily: fonts.label, fontSize: 12, letterSpacing: 0.8, color: colors.paperInk },
  miniReceiptText: { flex: 1, fontFamily: fonts.label, fontSize: 11, color: colors.paperInk },
  miniReceiptVal: { fontFamily: fonts.label, fontSize: 11, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  miniReceiptTotal: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2, paddingTop: 4, borderTopWidth: 2, borderColor: colors.paperInk },
  miniReceiptTotalText: { fontFamily: fonts.display, fontSize: 15, color: colors.paperInk },

  sticker: { width: STICKER_WIDTH },
  stickerCard: { width: CARD_WIDTH - space.lg * 2, alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: space.lg },
  stickerPill: { backgroundColor: 'rgba(10, 11, 9, 0.8)', borderRadius: 18, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.14)' },
  stickerBody: { alignSelf: 'flex-start', marginBottom: space.xs },
  stickerBodyCenter: { alignItems: 'center', marginBottom: 4 },
  stickerBrandRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  stickerTitle: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1.4, color: colors.ink2 },
  stickerCenterText: { textAlign: 'center' },
  stickerNumber: { fontFamily: fonts.display, fontSize: 40, lineHeight: 48, color: colors.onPhoto },
  stickerFacts: { fontFamily: fonts.label, fontSize: 14, lineHeight: 19, letterSpacing: 1, color: colors.onPhoto },
  stickerLifts: { marginTop: 2, alignItems: 'center', gap: 2 },
  stickerLift: { fontFamily: fonts.bodyStrong, fontSize: 13, color: colors.onPhoto },
  stickerStampBox: { marginTop: 4, paddingHorizontal: 8, paddingVertical: 2, borderWidth: 1.5, borderRadius: 4 },
  stickerStampText: { fontFamily: fonts.display, fontSize: 12, lineHeight: 15, letterSpacing: 0.6 },
  stickerNote: { marginTop: 2, fontFamily: fonts.body, fontSize: 12, lineHeight: 16, color: colors.ink2 },
  stickerBest: { marginTop: 2, fontFamily: fonts.label, fontSize: 13, letterSpacing: 1, color: colors.volt },
  stickerSpot: { position: 'absolute', left: STICKER_MARGIN, bottom: STICKER_MARGIN, transformOrigin: 'left bottom' },
  stickerAlone: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.md },

  paceCard: { backgroundColor: colors.surface, gap: space.xs },
  paceHeader: { marginTop: space.xs, gap: space.xs },
  paceKind: { fontFamily: fonts.label, fontSize: 12, letterSpacing: 2, color: colors.volt },
  paceHero: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm, marginTop: space.xs },
  paceBig: { fontFamily: fonts.display, fontSize: 76, lineHeight: 82, fontVariant: ['tabular-nums'] },
  paceUnit: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, color: colors.volt },
  paceArt: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm },
  paceMeta: { fontFamily: fonts.label, fontSize: 12, letterSpacing: 1.2, color: colors.ink3, textAlign: 'center' },
  paceStats: { flexDirection: 'row', gap: space.md, paddingTop: space.sm, borderTopWidth: 1.5, borderColor: colors.line },
  paceStatVal: { fontFamily: fonts.display, fontSize: 30, lineHeight: 34, color: colors.volt, fontVariant: ['tabular-nums'] },
  paceStatLbl: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 1, color: colors.ink3 },

  bibCard: { padding: 0, backgroundColor: colors.paper },
  bibHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md, paddingVertical: space.md, backgroundColor: colors.volt },
  bibPin: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.bg, borderWidth: 1.5, borderColor: colors.voltInk },
  bibBody: { flex: 1, padding: space.lg, gap: space.xs, justifyContent: 'space-between' },
  bibMetaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  bibDivision: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 1.2, color: colors.paperInk },
  bibNumberBox: { alignItems: 'center', justifyContent: 'center', paddingVertical: space.xs },
  bibNumber: { fontFamily: fonts.display, fontSize: 82, lineHeight: 86, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  bibUnit: { fontFamily: fonts.label, fontSize: 15, letterSpacing: 3, color: colors.paperInk },
  bibStamp: { alignSelf: 'center', paddingHorizontal: space.sm, paddingVertical: 2, borderWidth: 2, borderColor: colors.paperInk, borderRadius: 4, transform: [{ rotate: '-2deg' }] },
  bibStampText: { fontFamily: fonts.display, fontSize: 15, lineHeight: 19, letterSpacing: 0.8, color: colors.paperInk },
  bibRule: { borderTopWidth: 2, borderColor: colors.paperInk, marginVertical: space.xs },
  bibRunner: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  bibName: { fontFamily: fonts.display, fontSize: 20, lineHeight: 22, color: colors.paperInk },
  bibNote: { fontFamily: fonts.body, fontSize: 12, lineHeight: 16, color: colors.paperInk, opacity: 0.78 },
  bibSplits: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
  bibSplitBox: { flex: 1, padding: space.sm, borderWidth: 1.5, borderColor: colors.paperInk, borderRadius: 6, alignItems: 'center' },
  bibSplitVal: { fontFamily: fonts.display, fontSize: 24, lineHeight: 28, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  bibSplitLbl: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 1, color: colors.paperInk },
  bibFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md, paddingVertical: space.sm, backgroundColor: colors.bg },
  bibFooterText: { flex: 1, fontFamily: fonts.label, fontSize: 10, letterSpacing: 1, color: colors.volt, textAlign: 'center' },

  bodyCard: { backgroundColor: colors.surface, gap: space.xs },
  calCard: { backgroundColor: colors.surface, gap: space.sm },
  calHeaderRow: { alignItems: 'flex-start', gap: 4 },
  calTitle: { fontFamily: fonts.display, fontSize: 28, lineHeight: 32, color: colors.ink },
  calStamp: { paddingHorizontal: 7, paddingVertical: 2, borderWidth: 1.5, borderRadius: 4 },
  calStampText: { fontFamily: fonts.display, fontSize: 12, lineHeight: 15, letterSpacing: 0.5 },
  podTitle: { fontFamily: fonts.display, fontSize: 28, lineHeight: 32, color: colors.ink },
  calBox: { flex: 1, justifyContent: 'center', paddingVertical: space.sm, paddingHorizontal: space.sm, borderRadius: 14, backgroundColor: colors.bg, borderWidth: 1, borderColor: 'rgba(212, 255, 58, 0.16)' },
  calMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2, paddingBottom: 6, marginBottom: 4, borderBottomWidth: 1, borderColor: colors.line },
  calMetaLeft: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 1.4, color: colors.ink3 },
  calMetaRight: { fontFamily: fonts.display, fontSize: 13, lineHeight: 15, letterSpacing: 0.6, color: colors.volt },
  calGrid: { gap: 5 },
  calGridCompact: { gap: 2 },
  calRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 2 },
  calNowRow: { paddingVertical: 3, marginTop: 1, borderRadius: 8, backgroundColor: 'rgba(212, 255, 58, 0.08)', borderWidth: 1, borderColor: 'rgba(212, 255, 58, 0.24)' },
  calHead: { flex: 1, textAlign: 'center', fontFamily: fonts.label, fontSize: 10, letterSpacing: 0.5, color: colors.ink3 },
  calCell: { flex: 1, height: 24, alignItems: 'center', justifyContent: 'center' },
  calCellMonth: { flex: 1, height: 30, alignItems: 'center', justifyContent: 'center' },
  calCellCompact: { flex: 1, height: 17, alignItems: 'center', justifyContent: 'center' },
  calDot: { width: 17, height: 17, borderRadius: 6, backgroundColor: colors.surface2 },
  calDotGlow: { shadowColor: colors.volt, shadowOpacity: 0.45, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
  calDotCompact: { width: 11, height: 11, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.16)' },
  calDay: { width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface2 },
  calDayCompact: { width: 17, height: 17, borderRadius: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.14)' },
  calDayLit: { backgroundColor: colors.volt },
  calDayNum: { fontFamily: fonts.label, fontSize: 11, color: colors.ink3 },
  calDayNumCompact: { fontFamily: fonts.label, fontSize: 8.5, color: colors.ink2 },
  calDayNumLit: { color: colors.voltInk, fontFamily: fonts.bodyStrong },
  calFuture: { opacity: 0.25 },
  calLblCol: { width: 26, fontFamily: fonts.label, fontSize: 9, letterSpacing: 0.8, color: colors.volt },
  calCntCol: { width: 20, textAlign: 'right', fontFamily: fonts.display, fontSize: 14, color: colors.ink },
  calCntHit: { color: colors.volt },
  calCntZero: { color: colors.ink3 },
  calNote: { fontFamily: fonts.bodyStrong, fontSize: 13, lineHeight: 17, color: colors.ink2 },
  calStats: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: space.xs, borderTopWidth: 1, borderColor: colors.line },

  photoCalWrap: { padding: space.md },
  photoCalPanel: { padding: space.sm, gap: 6, borderRadius: 12, backgroundColor: 'rgba(11, 12, 9, 0.82)', borderWidth: 1, borderColor: 'rgba(212, 255, 58, 0.28)' },
  photoCalHeader: { alignItems: 'flex-start', gap: 4 },
  photoCalTitle: { fontFamily: fonts.display, fontSize: 18, lineHeight: 20, color: colors.ink },
  photoCalStats: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.xs, paddingTop: 4, borderTopWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  photoCalStatVal: { fontFamily: fonts.display, fontSize: 18, lineHeight: 20, color: colors.volt },
  photoCalStatSub: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 0.8, color: colors.ink2 },

  podStage: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: space.xs, flex: 1, paddingBottom: space.xs },
  podStep: { flex: 1, alignItems: 'center', gap: 3 },
  podName: { fontFamily: fonts.bodyStrong, fontSize: 11, color: colors.ink, maxWidth: '100%' },
  podBag: { fontFamily: fonts.display, fontSize: 9, letterSpacing: 0.6, color: colors.warn },
  podBlock: { alignSelf: 'stretch', backgroundColor: colors.surface2, borderTopLeftRadius: 8, borderTopRightRadius: 8, alignItems: 'center', justifyContent: 'center', gap: 1 },
  podBlockFirst: { backgroundColor: colors.volt },
  podScore: { fontFamily: fonts.display, fontSize: 22, lineHeight: 24, color: colors.ink, fontVariant: ['tabular-nums'] },
  podScoreFirst: { color: colors.voltInk, fontSize: 26, lineHeight: 28 },
  podRank: { fontFamily: fonts.label, fontSize: 10, color: colors.ink3 },
  podRankFirst: { color: colors.voltInk },
  podRest: { gap: 5, paddingTop: space.xs, borderTopWidth: 1, borderColor: colors.line },
  podRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  podRowRank: { width: 14, fontFamily: fonts.display, fontSize: 14, color: colors.ink3, textAlign: 'center' },
  podRowName: { flex: 1, fontFamily: fonts.bodyStrong, fontSize: 12, color: colors.ink },
  podRowScore: { fontFamily: fonts.display, fontSize: 15, color: colors.ink2, fontVariant: ['tabular-nums'] },
  authorMeta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bodyDate: { fontFamily: fonts.label, fontSize: 12, letterSpacing: 1, color: colors.ink3 },
  bodyTitle: { fontFamily: fonts.display, fontSize: 36, lineHeight: 38, color: colors.ink },
  verdictBadge: { alignSelf: 'flex-start', paddingHorizontal: space.sm, paddingVertical: 2, borderWidth: 2, borderRadius: 4 },
  verdictBadgeText: { fontFamily: fonts.display, fontSize: 14, lineHeight: 18, letterSpacing: 0.5 },
  bodyArt: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bodyNote: { fontFamily: fonts.bodyStrong, fontSize: 13, lineHeight: 17, color: colors.ink2 },
  bodyBest: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1, color: colors.volt },
  bodyStatsStack: { gap: space.sm },
  bodySubStats: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm, paddingTop: space.xs, borderTopWidth: 1, borderTopColor: colors.line },
  stats: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: space.xs },

  voltCard: { backgroundColor: colors.volt },
  voltSmall: { fontFamily: fonts.label, fontSize: 12, letterSpacing: 1, color: colors.voltInk },
  voltMiddle: { flex: 1, justifyContent: 'center', gap: 3 },
  voltStamp: { alignSelf: 'flex-start', paddingHorizontal: space.sm, paddingVertical: 2, borderWidth: 2, borderColor: colors.voltInk, borderRadius: 4, marginBottom: 4 },
  voltStampText: { fontFamily: fonts.display, fontSize: 15, lineHeight: 19, color: colors.voltInk, letterSpacing: 0.5 },
  voltNumber: { fontFamily: fonts.display, fontSize: 68, lineHeight: 82, color: colors.voltInk, fontVariant: ['tabular-nums'] },
  voltUnit: { fontFamily: fonts.label, fontSize: 15, letterSpacing: 2, color: colors.voltInk },
  voltLine: { marginTop: space.xs, fontFamily: fonts.bodyStrong, fontSize: 14, lineHeight: 18, color: colors.voltInk },
  voltFactsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm, paddingVertical: space.sm, borderTopWidth: 1.5, borderColor: 'rgba(10,11,9,0.28)' },
  voltFactVal: { fontFamily: fonts.display, fontSize: 24, lineHeight: 26, color: colors.voltInk, fontVariant: ['tabular-nums'] },
  voltLines: { gap: 3, paddingTop: space.sm, borderTopWidth: 2, borderColor: colors.voltInk },
  voltSplitGrid: { flexDirection: 'row', gap: space.md, paddingTop: space.md, borderTopWidth: 2, borderColor: colors.voltInk },
  voltSplitVal: { fontFamily: fonts.display, fontSize: 34, lineHeight: 38, color: colors.voltInk, fontVariant: ['tabular-nums'] },
  voltTitle: { fontFamily: fonts.display, fontSize: 26, lineHeight: 28, color: colors.voltInk },
  voltLineName: { flex: 1, fontFamily: fonts.bodyStrong, fontSize: 14, color: colors.voltInk },
  voltLineValue: { fontFamily: fonts.bodyStrong, fontSize: 14, color: colors.voltInk, fontVariant: ['tabular-nums'] },

  gridCard: { padding: GRID_GAP, gap: GRID_GAP, backgroundColor: colors.bg },
  gridRow: { flex: 1, flexDirection: 'row', gap: GRID_GAP },
  gridTile: { flex: 1, borderRadius: 12, overflow: 'hidden', padding: 10 },
  gridDarkTile: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  gridPhotoTile: { padding: 0 },
  gridCenterTile: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  gridBodyTile: { flex: 1, justifyContent: 'space-between' },
  gridBodyCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  gridPlus: { fontFamily: fonts.display, fontSize: 30, lineHeight: 32, color: colors.volt },
  gridMiniLabel: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 1.2, color: colors.ink3 },
  gridCalTile: { paddingHorizontal: 7 },
  gridCalInner: { flex: 1, justifyContent: 'space-between' },
  gridCalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 3 },
  gridCalDays: { fontFamily: fonts.display, fontSize: 12, lineHeight: 14, color: colors.volt },
  gridCalWrap: { flex: 1, justifyContent: 'center' },
  gridFactsTile: { flex: 1, justifyContent: 'space-between' },
  gridFactsList: { flex: 1, justifyContent: 'center', gap: 6 },
  gridFactBig: { fontFamily: fonts.display, fontSize: 22, lineHeight: 24, color: colors.ink, fontVariant: ['tabular-nums'] },
  gridFactSub: { fontFamily: fonts.label, fontSize: 9, letterSpacing: 1, color: colors.ink3 },
  gridPaperTile: { backgroundColor: colors.paper, justifyContent: 'space-between', gap: 6 },
  gridPaperTop: { gap: 4 },
  gridPaperTitle: { fontFamily: fonts.display, fontSize: 14, lineHeight: 16, color: colors.paperInk },
  gridPaperRule: { borderTopWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(18,19,15,0.28)' },
  gridPaperList: { flex: 1, justifyContent: 'center', gap: 6 },
  gridPaperItem: { gap: 1 },
  gridPaperName: { fontFamily: fonts.bodyStrong, fontSize: 10, lineHeight: 12, color: colors.paperInk },
  gridPaperVal: { fontFamily: fonts.label, fontSize: 10, lineHeight: 12, letterSpacing: 0.4, color: colors.paperInk, opacity: 0.72, fontVariant: ['tabular-nums'] },
  gridPaperMore: { fontFamily: fonts.label, fontSize: 9, letterSpacing: 0.8, color: colors.paperInk, opacity: 0.55 },
  gridPaperFoot: { alignItems: 'center', gap: 4, paddingTop: 6, borderTopWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(18,19,15,0.28)' },
  gridPaperNote: { fontFamily: fonts.body, fontSize: 9, lineHeight: 12, color: colors.paperInk, textAlign: 'center' },
  gridVoltTile: { backgroundColor: colors.volt, justifyContent: 'space-between' },
  gridVoltTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  gridVoltHero: { gap: 2 },
  gridVoltNum: { fontFamily: fonts.display, color: colors.voltInk, fontVariant: ['tabular-nums'] },
  gridVoltLbl: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 1.2, color: colors.voltInk },
  gridVoltStamp: { alignSelf: 'flex-start', marginTop: 4, paddingHorizontal: 5, paddingVertical: 1.5, borderWidth: 1.5, borderColor: colors.voltInk, borderRadius: 3 },
  gridVoltStampText: { fontFamily: fonts.display, fontSize: 9, lineHeight: 11, letterSpacing: 0.4, color: colors.voltInk },
  gridVoltFacts: { gap: 1, paddingTop: 6, borderTopWidth: 1, borderColor: 'rgba(10,11,9,0.25)' },
  gridVoltFactLine: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 0.8, color: colors.voltInk },
  gridVoltDate: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 1, color: colors.voltInk },
  grid: { flexDirection: 'row', flexWrap: 'wrap', alignContent: 'center', gap: GRID_GAP, padding: GRID_GAP },
  tile: { width: CARD_WIDTH * TILE_SCALE, height: CARD_HEIGHT * TILE_SCALE, overflow: 'hidden' },
  tileRounded: { borderRadius: 6 },
  tileInner: { width: CARD_WIDTH, height: CARD_HEIGHT, transform: [{ scale: TILE_SCALE }], transformOrigin: 'left top' },
  tileMark: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.xs, borderRadius: 6, borderWidth: 1, borderColor: colors.line },

  receipt: { flex: 1, gap: 4, padding: space.lg, paddingBottom: space.md, backgroundColor: colors.paper, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  receiptMark: { alignSelf: 'center' },
  receiptSubRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  receiptStamp: { alignSelf: 'center', marginTop: 2, paddingHorizontal: space.sm, paddingVertical: 1, borderWidth: 2, borderColor: colors.paperInk, borderRadius: 3, transform: [{ rotate: '-2deg' }] },
  receiptStampText: { fontFamily: fonts.display, fontSize: 14, lineHeight: 18, letterSpacing: 0.8, color: colors.paperInk },
  receiptSmall: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 1, color: colors.paperInk, textAlign: 'center' },
  rule: { marginVertical: 4, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: colors.paperInk },
  receiptTitle: { fontFamily: fonts.label, fontSize: 16, letterSpacing: 1, color: colors.paperInk },
  receiptText: { flex: 1, fontFamily: fonts.label, fontSize: 14, letterSpacing: 0.5, color: colors.paperInk },
  receiptValue: { flexShrink: 1, fontFamily: fonts.label, fontSize: 14, letterSpacing: 0.5, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  receiptTotal: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4, paddingTop: 6, borderTopWidth: 3, borderColor: colors.paperInk },
  receiptTotalLabel: { fontFamily: fonts.display, fontSize: 22, color: colors.paperInk },
  receiptTotalValue: { fontFamily: fonts.display, fontSize: 26, lineHeight: 32, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  receiptEnd: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 3 },
  barcode: { flexDirection: 'row', alignItems: 'flex-end', height: 24 },
});

