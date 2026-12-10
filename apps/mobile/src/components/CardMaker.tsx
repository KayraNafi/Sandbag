import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { CardData } from '@/domain/card';
import { colors, fonts, radius, space } from '@/theme';
import { Icon } from './icons';
import { feel, Pop } from './motion';
import {
  CARD_HEIGHT, CARD_LOOK_LABELS, CARD_WIDTH, looksFor, needsPhoto, PHOTO_STYLE_LABELS, photoStylesFor, ShareCard, START_PHOTO, START_PLACE,
  type CardLook, type FeaturedPick, type PhotoOptions, type PhotoStyle, type PhotoTransform, type StickerPlace,
} from './ShareCard';
import { NoPhotoAccess, saveImage, shareImage } from './saveImage';
import { shrinkPhoto } from './shrinkPhoto';
import { toast } from './Toast';
import { Button } from './ui';

const CARD_GAP = 12;
const STEP = CARD_WIDTH + CARD_GAP;
type PhotoTool = 'style' | 'lift' | 'show' | 'line' | 'photo';

/** Swipe through the ways to show it off, then save or share the one you like. */
export function CardMaker({ data, seed, initialLook, allowedLooks, calendarOnly = false, keyboardOpen = false, onPost }: {
  data: CardData;
  seed: string;
  initialLook?: CardLook;
  allowedLooks?: CardLook[];
  calendarOnly?: boolean;
  keyboardOpen?: boolean;
  onPost?: (look: CardLook) => void;
}) {
  const baseLooks = looksFor(data);
  const looks = allowedLooks?.length
    ? allowedLooks.filter((item) => baseLooks.includes(item))
    : baseLooks;
  const photoStyles = photoStylesFor(data, calendarOnly);
  const defaultAt = Math.max(0, looks.findIndex((item) => !needsPhoto(item)));
  const startAt = initialLook && looks.includes(initialLook) ? looks.indexOf(initialLook) : defaultAt;
  const cards = useRef<(ComponentRef<typeof View> | null)[]>([]);
  const pageScroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const lastPageHeight = useRef(0);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const didInit = useRef(false);
  // Prevents intermediate scroll frames after tapping a tab from fighting setLookAt.
  const scrollLock = useRef<number | null>(null);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [shownWidth, setShownWidth] = useState(0);
  const [lookAt, setLookAt] = useState(startAt);
  const [sharing, setSharing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoTransform, setPhotoTransform] = useState<PhotoTransform>(START_PHOTO);
  const [photoStyle, setPhotoStyle] = useState<PhotoStyle>(() => (calendarOnly && data.calendar ? 'calendar' : 'poster'));
  const [featured, setFeatured] = useState<FeaturedPick>(() => data.featuredIndex ?? 0);
  const [showStamp, setShowStamp] = useState(true);
  const [showBody, setShowBody] = useState(true);
  const [showAvatar, setShowAvatar] = useState(true);
  const [showTitle, setShowTitle] = useState(true);
  const [showNote, setShowNote] = useState(true);
  const [customNote, setCustomNote] = useState('');
  const [darkScrim, setDarkScrim] = useState(false);
  const [pickedLines, setPickedLines] = useState<number[] | 'none'>([]);
  const [tool, setTool] = useState<PhotoTool>('style');
  // Kept here, so the grid shows the photo just as it was arranged.
  const [place, setPlace] = useState<StickerPlace>(START_PLACE);
  const look = looks[lookAt] ?? looks[0]!;
  // The picked card sits in the middle with the others peeking either side, so every one, the last included, can be picked.
  const side = Math.max(space.lg, (shownWidth - CARD_WIDTH) / 2);

  const photoOptions = useMemo<PhotoOptions>(() => ({
    style: photoStyles.includes(photoStyle) ? photoStyle : 'poster',
    featured,
    showStamp,
    showBody,
    showAvatar,
    showTitle,
    showNote,
    customNote,
    darkScrim,
    pickedLines,
  }), [photoStyles, photoStyle, featured, showStamp, showBody, showAvatar, showTitle, showNote, customNote, darkScrim, pickedLines]);

  useEffect(() => {
    if (shownWidth > 0 && !didInit.current) {
      didInit.current = true;
      if (startAt > 0) {
        scrollLock.current = startAt;
        scroller.current?.scrollTo({ x: startAt * STEP, animated: false });
        lockTimer.current = setTimeout(() => { scrollLock.current = null; }, 250);
      }
    }
  }, [shownWidth, startAt]);

  useEffect(() => () => {
    if (lockTimer.current) clearTimeout(lockTimer.current);
  }, []);

  useEffect(() => {
    if (!keyboardOpen) return;
    const frame = requestAnimationFrame(() => pageScroller.current?.scrollToEnd({ animated: true }));
    return () => cancelAnimationFrame(frame);
  }, [keyboardOpen]);

  const show = (at: number) => {
    feel.tap();
    if (lockTimer.current) clearTimeout(lockTimer.current);
    scrollLock.current = at;
    setLookAt(at);
    // On web, animated scrollTo triggers intermediate scroll events that bounce snapToInterval; jump cleanly.
    scroller.current?.scrollTo({ x: at * STEP, animated: Platform.OS !== 'web' });
    lockTimer.current = setTimeout(() => { scrollLock.current = null; }, 450);
  };

  const handleScroll = (x: number) => {
    if (scrollLock.current !== null) {
      if (Math.abs(x - scrollLock.current * STEP) < 8) {
        scrollLock.current = null;
        if (lockTimer.current) clearTimeout(lockTimer.current);
      }
      return;
    }
    const next = Math.max(0, Math.min(looks.length - 1, Math.round(x / STEP)));
    if (next !== lookAt) setLookAt(next);
  };

  const pickPhoto = async () => {
    feel.tap();
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
      const uri = picked.assets?.[0]?.uri;
      if (!picked.canceled && uri) {
        setPhoto(await shrinkPhoto(uri));
        setPhotoTransform(START_PHOTO);
      }
    } catch {
      toast('Couldn’t open your photos.');
    }
  };
  const share = async () => {
    const view = cards.current[lookAt];
    if (!view) return;
    setSharing(true);
    try {
      const outcome = await shareImage(view, `sandbag-${data.date}-${look}`);
      if (outcome === 'saved' && Platform.OS !== 'web') toast('Saved to your photos.');
      feel.win();
    } catch (error) {
      console.warn('Sharing the card failed', error);
      toast(error instanceof NoPhotoAccess
        ? 'Sandbag can’t add to your photos. Allow it in Settings.'
        : 'Couldn’t make the picture. A screenshot works just as well.');
    }
    setSharing(false);
  };
  const save = async () => {
    const view = cards.current[lookAt];
    if (!view) return;
    setSaving(true);
    try {
      await saveImage(view, `sandbag-${data.date}-${look}`);
      toast(Platform.OS === 'web' ? 'Downloaded.' : 'Saved to your photos.');
      feel.win();
    } catch (error) {
      console.warn('Saving the card failed', error);
      toast(error instanceof NoPhotoAccess
        ? 'Sandbag can’t add to your photos. Allow it in Settings.'
        : 'Couldn’t make the picture. A screenshot works just as well.');
    }
    setSaving(false);
  };

  const hasBody = Boolean(data.load && Object.keys(data.load).length > 0);
  const supportsLine = photoOptions.style === 'calendar' || photoOptions.style === 'poster' || photoOptions.style === 'frame' || photoOptions.style === 'tape';
  const zoomPhoto = (delta: number) => {
    feel.tap();
    setPhotoTransform((curr) => ({ ...curr, scale: Math.max(0.8, Math.min(2.6, Math.round((curr.scale + delta) * 10) / 10)) }));
  };
  const movedOrZoomed = photoTransform.x !== 0 || photoTransform.y !== 0 || photoTransform.scale !== 1 || place.x !== 0 || place.y !== 0 || place.size !== 1;

  const toggleLinePick = (index: number) => {
    feel.tap();
    setPickedLines((curr) => {
      const list = curr === 'none' ? [] : curr;
      if (list.includes(index)) return list.filter((item) => item !== index);
      if (list.length >= 5) {
        toast('Up to 5 lifts fit on the card.');
        return list;
      }
      return [...list, index];
    });
  };

  const isListLook = look === 'receipt' || look === 'volt' || look === 'grid';
  const tools: { key: PhotoTool; label: string }[] = look === 'photo'
    ? [
        { key: 'style', label: 'Style' },
        ...(!calendarOnly && data.lines.length > 0 && photoOptions.style !== 'calendar' ? [{ key: 'lift' as const, label: 'Lift' }] : []),
        { key: 'show', label: 'Show' },
        ...(supportsLine ? [{ key: 'line' as const, label: 'Line' }] : []),
        ...(photo ? [{ key: 'photo' as const, label: 'Photo' }] : []),
      ]
    : look === 'sticker'
      ? [
          ...(data.lines.length > 0 ? [{ key: 'lift' as const, label: 'Lift' }] : []),
          { key: 'show', label: 'Show' },
          { key: 'line', label: 'Line' },
        ]
      : [
          ...(isListLook && data.lines.length > 0 ? [{ key: 'lift' as const, label: 'Lifts' }] : []),
          { key: 'show', label: 'Show' },
          { key: 'line', label: 'Line' },
          ...(look === 'grid' ? [{ key: 'photo' as const, label: 'Photo' }] : []),
        ];
  const activeTool = tools.some((item) => item.key === tool) ? tool : tools[0]!.key;

  return (
    <View style={styles.flex}>
      <ScrollView
        ref={pageScroller}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.pageContent}
        onLayout={(event) => {
          const height = event.nativeEvent.layout.height;
          if (keyboardOpen && height < lastPageHeight.current) {
            pageScroller.current?.scrollToEnd({ animated: true });
          }
          lastPageHeight.current = height;
        }}
        style={styles.flex}
      >
        {looks.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs} style={styles.tabsWrap}>
            {looks.map((name, at) => (
              <Pressable
                key={name}
                accessibilityRole="button"
                accessibilityLabel={`Show the ${name} card`}
                accessibilityState={{ selected: at === lookAt }}
                onPress={() => show(at)}
                style={[styles.tab, at === lookAt && styles.tabOn]}
              >
                <Text style={[styles.tabText, at === lookAt && styles.tabTextOn]}>
                  {name === 'pace' && data.activity === 'walk' ? 'Trail' : CARD_LOOK_LABELS[name]}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        <ScrollView
          ref={scroller}
          horizontal
          onLayout={(event) => setShownWidth(event.nativeEvent.layout.width)}
          showsHorizontalScrollIndicator={false}
          snapToInterval={Platform.OS === 'web' ? undefined : STEP}
          decelerationRate="fast"
          onScrollBeginDrag={() => {
            scrollLock.current = null;
            if (lockTimer.current) clearTimeout(lockTimer.current);
          }}
          onScroll={(event) => handleScroll(event.nativeEvent.contentOffset.x)}
          scrollEventThrottle={32}
          contentContainerStyle={[styles.cards, { paddingHorizontal: side }]}
          style={styles.scroller}
        >
          {looks.map((name, at) => (
            <Pop key={name} delay={at * 50}>
              {/* The checks show the sticker has no background of its own; the rounding stays on screen, so a saved story has no dark corners. */}
              <View style={[name === 'sticker' ? styles.clearBehind : name === 'receipt' ? undefined : styles.rounded, at !== lookAt && styles.aside]}>
                <ShareCard
                  ref={(view) => { cards.current[at] = view; }}
                  look={name}
                  data={data}
                  seed={seed}
                  photo={photo}
                  photoTransform={photoTransform}
                  photoOptions={photoOptions}
                  place={place}
                  onPhotoTransform={at === lookAt ? setPhotoTransform : undefined}
                  onPlace={at === lookAt ? setPlace : undefined}
                  onPickPhoto={() => void pickPhoto()}
                />
              </View>
            </Pop>
          ))}
        </ScrollView>

        {tools.length > 0 ? (
          <View style={styles.studio}>
            <View style={styles.toolBar}>
              {tools.map((item) => {
                const on = activeTool === item.key;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onPress={() => { feel.tap(); setTool(item.key); }}
                    style={[styles.toolTab, on && styles.toolTabOn]}
                  >
                    <Text style={[styles.toolLabel, on && styles.toolLabelOn]}>{item.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.toolSlot}>
              {activeTool === 'style' ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
                  {photoStyles.map((styleName) => (
                    <Pressable
                      key={styleName}
                      accessibilityRole="button"
                      accessibilityState={{ selected: photoOptions.style === styleName }}
                      onPress={() => { feel.tap(); setPhotoStyle(styleName); }}
                      style={[styles.chip, photoOptions.style === styleName && styles.chipOn]}
                    >
                      <Text style={[styles.chipText, photoOptions.style === styleName && styles.chipTextOn]}>
                        {PHOTO_STYLE_LABELS[styleName]}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}

              {activeTool === 'lift' ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
                  {isListLook ? (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: Array.isArray(pickedLines) && pickedLines.length === 0 }}
                        onPress={() => { feel.tap(); setPickedLines([]); }}
                        style={[styles.chip, Array.isArray(pickedLines) && pickedLines.length === 0 && styles.chipOn]}
                      >
                        <Text style={[styles.chipText, Array.isArray(pickedLines) && pickedLines.length === 0 && styles.chipTextOn]}>Auto</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: pickedLines === 'none' }}
                        onPress={() => { feel.tap(); setPickedLines('none'); }}
                        style={[styles.chip, pickedLines === 'none' && styles.chipOn]}
                      >
                        <Text style={[styles.chipText, pickedLines === 'none' && styles.chipTextOn]}>None</Text>
                      </Pressable>
                      {data.lines.map((line, i) => {
                        const on = Array.isArray(pickedLines) && pickedLines.includes(i);
                        return (
                          <Pressable
                            key={`${line.name}-${i}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected: on }}
                            onPress={() => toggleLinePick(i)}
                            style={[styles.chip, on && styles.chipOn]}
                          >
                            <Text numberOfLines={1} style={[styles.chipText, on && styles.chipTextOn]}>{line.name}</Text>
                          </Pressable>
                        );
                      })}
                    </>
                  ) : (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: featured === 'top3' }}
                        onPress={() => { feel.tap(); setFeatured('top3'); }}
                        style={[styles.chip, featured === 'top3' && styles.chipOn]}
                      >
                        <Text style={[styles.chipText, featured === 'top3' && styles.chipTextOn]}>Top 3</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: featured === 'none' }}
                        onPress={() => { feel.tap(); setFeatured('none'); }}
                        style={[styles.chip, featured === 'none' && styles.chipOn]}
                      >
                        <Text style={[styles.chipText, featured === 'none' && styles.chipTextOn]}>None</Text>
                      </Pressable>
                      {data.lines.map((line, i) => (
                        <Pressable
                          key={`${line.name}-${i}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected: featured === i }}
                          onPress={() => { feel.tap(); setFeatured(i); }}
                          style={[styles.chip, featured === i && styles.chipOn]}
                        >
                          <Text numberOfLines={1} style={[styles.chipText, featured === i && styles.chipTextOn]}>{line.name}</Text>
                        </Pressable>
                      ))}
                    </>
                  )}
                </ScrollView>
              ) : null}

              {activeTool === 'show' ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
                  {data.verdict ? (
                    <Pressable accessibilityRole="button" accessibilityState={{ selected: showStamp }} onPress={() => { feel.tap(); setShowStamp((v) => !v); }} style={[styles.chip, showStamp && styles.chipOn]}>
                      <Text style={[styles.chipText, showStamp && styles.chipTextOn]}>Stamp</Text>
                    </Pressable>
                  ) : null}
                  {hasBody && (look === 'sticker' || look === 'grid' || (look === 'photo' && photoOptions.style !== 'receipt' && photoOptions.style !== 'calendar')) ? (
                    <Pressable accessibilityRole="button" accessibilityState={{ selected: showBody }} onPress={() => { feel.tap(); setShowBody((v) => !v); }} style={[styles.chip, showBody && styles.chipOn]}>
                      <Text style={[styles.chipText, showBody && styles.chipTextOn]}>Muscles</Text>
                    </Pressable>
                  ) : null}
                  {data.author && look !== 'podium' && (look !== 'photo' || supportsLine) ? (
                    <Pressable accessibilityRole="button" accessibilityState={{ selected: showAvatar }} onPress={() => { feel.tap(); setShowAvatar((v) => !v); }} style={[styles.chip, showAvatar && styles.chipOn]}>
                      <Text style={[styles.chipText, showAvatar && styles.chipTextOn]}>Avatar</Text>
                    </Pressable>
                  ) : null}
                  {look !== 'pace' && look !== 'bib' && (look !== 'photo' || (photoOptions.style !== 'clean' && photoOptions.style !== 'bib')) ? (
                    <Pressable accessibilityRole="button" accessibilityState={{ selected: showTitle }} onPress={() => { feel.tap(); setShowTitle((v) => !v); }} style={[styles.chip, showTitle && styles.chipOn]}>
                      <Text style={[styles.chipText, showTitle && styles.chipTextOn]}>Title</Text>
                    </Pressable>
                  ) : null}
                  {look === 'sticker' || (look === 'photo' && (photoOptions.style === 'poster' || photoOptions.style === 'calendar')) ? (
                    <Pressable accessibilityRole="button" accessibilityState={{ selected: darkScrim }} onPress={() => { feel.tap(); setDarkScrim((v) => !v); }} style={[styles.chip, darkScrim && styles.chipOn]}>
                      <Text style={[styles.chipText, darkScrim && styles.chipTextOn]}>{look === 'sticker' ? 'Backdrop' : 'Darker shade'}</Text>
                    </Pressable>
                  ) : null}
                </ScrollView>
              ) : null}

              {activeTool === 'line' ? (
                <View style={styles.inlineRow}>
                  <Pressable accessibilityRole="button" accessibilityState={{ selected: showNote }} onPress={() => { feel.tap(); setShowNote((v) => !v); }} style={[styles.chip, showNote && styles.chipOn]}>
                    <Text style={[styles.chipText, showNote && styles.chipTextOn]}>{showNote ? 'On' : 'Off'}</Text>
                  </Pressable>
                  {showNote ? (
                    <TextInput
                      accessibilityLabel="Custom line on card"
                      maxLength={90}
                      returnKeyType="done"
                      value={customNote}
                      onChangeText={setCustomNote}
                      onFocus={() => pageScroller.current?.scrollToEnd({ animated: true })}
                      placeholder={look === 'receipt' ? (data.receiptFooter ?? 'Type your own line…') : (data.verdict?.note ?? data.quip ?? 'Type your own line…')}
                      placeholderTextColor={colors.ink3}
                      style={styles.noteInput}
                    />
                  ) : (
                    <Text style={styles.offHint}>Caption line hidden</Text>
                  )}
                  {showNote && customNote ? (
                    <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setCustomNote('')}>
                      <Text style={styles.actionLink}>Reset</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {activeTool === 'photo' ? (
                photo ? (
                  <View style={styles.inlineRow}>
                    {look === 'photo' ? (
                      <>
                        <Pressable accessibilityRole="button" accessibilityLabel="Zoom out photo" onPress={() => zoomPhoto(-0.2)} style={styles.chip}>
                          <Text style={styles.chipText}>−</Text>
                        </Pressable>
                        <Text style={styles.zoomLabel}>{Math.round(photoTransform.scale * 100)}%</Text>
                        <Pressable accessibilityRole="button" accessibilityLabel="Zoom in photo" onPress={() => zoomPhoto(0.2)} style={styles.chip}>
                          <Text style={styles.chipText}>+</Text>
                        </Pressable>
                        {movedOrZoomed ? (
                          <Pressable accessibilityRole="button" onPress={() => { feel.tap(); setPhotoTransform(START_PHOTO); setPlace(START_PLACE); }} style={styles.chip}>
                            <Text style={styles.chipText}>Reset</Text>
                          </Pressable>
                        ) : null}
                      </>
                    ) : (
                      <Pressable accessibilityRole="button" onPress={() => { feel.tap(); setPhoto(null); }} style={styles.chip}>
                        <Text style={styles.chipText}>Remove photo</Text>
                      </Pressable>
                    )}
                    <View style={styles.flex} />
                    <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void pickPhoto()}>
                      <Text style={styles.actionLink}>Change</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={styles.inlineRow}>
                    <Pressable accessibilityRole="button" onPress={() => void pickPhoto()} style={[styles.chip, styles.chipOn]}>
                      <Text style={[styles.chipText, styles.chipTextOn]}>+ Add photo</Text>
                    </Pressable>
                    <Text style={styles.offHint}>Optional — tap top-left tile or here</Text>
                  </View>
                )
              ) : null}
            </View>
          </View>
        ) : null}
        {look === 'sticker' ? <Text style={styles.hint}>See-through, so it goes on top of any photo or story.</Text> : null}
      </ScrollView>

      {!keyboardOpen ? (
        <View style={styles.footerRow}>
          {needsPhoto(look) && !photo ? (
            <View style={styles.flex}><Button title="Choose photo" onPress={() => void pickPhoto()} /></View>
          ) : (
            <>
              <View style={styles.flex}>
                <Button title="Share" busy={sharing} onPress={() => void share()} />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save picture"
                disabled={saving || sharing}
                onPress={() => void save()}
                style={({ pressed }) => [styles.saveIconBtn, pressed && styles.pressed, (saving || sharing) && styles.off]}
              >
                <Icon name="download" size={22} color={colors.ink} />
              </Pressable>
              {onPost ? (
                <View style={styles.flex}>
                  <Button title="Post to Crew" variant="ghost" onPress={() => onPost(look)} />
                </View>
              ) : null}
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pageContent: { paddingBottom: space.xs },
  tabsWrap: { flexGrow: 0, marginTop: space.xs },
  tabs: { gap: space.xs, paddingVertical: 2 },
  tab: { paddingHorizontal: space.md, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  tabOn: { borderColor: colors.volt, backgroundColor: colors.volt },
  tabText: { fontFamily: fonts.label, fontSize: 14, letterSpacing: 0.5, color: colors.ink2 },
  tabTextOn: { color: colors.voltInk },
  scroller: { flexGrow: 0, marginHorizontal: -space.lg, marginTop: space.sm },
  cards: { gap: CARD_GAP, height: CARD_HEIGHT },
  aside: { opacity: 0.4 },
  rounded: { borderRadius: radius.lg, overflow: 'hidden' },
  clearBehind: { borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.surface },

  studio: { marginTop: space.sm, gap: space.sm },
  toolBar: { flexDirection: 'row', justifyContent: 'center', gap: space.lg, borderBottomWidth: 1, borderColor: colors.line },
  toolTab: { paddingVertical: 6, borderBottomWidth: 2, borderBottomColor: 'transparent', marginBottom: -1 },
  toolTabOn: { borderBottomColor: colors.volt },
  toolLabel: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1, color: colors.ink3, textTransform: 'uppercase' },
  toolLabelOn: { color: colors.volt },
  toolSlot: { minHeight: 38, justifyContent: 'center' },
  strip: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: 1 },
  chip: { paddingHorizontal: space.md, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface2 },
  chipOn: { borderColor: colors.volt, backgroundColor: colors.doneBg },
  chipText: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 0.4, color: colors.ink2, maxWidth: 180 },
  chipTextOn: { color: colors.volt },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  noteInput: { flex: 1, minHeight: 34, paddingHorizontal: space.md, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, fontFamily: fonts.body, fontSize: 13, color: colors.ink },
  offHint: { flex: 1, fontFamily: fonts.body, fontSize: 13, color: colors.ink3 },
  zoomLabel: { fontFamily: fonts.label, fontSize: 13, color: colors.ink2, minWidth: 38, textAlign: 'center', fontVariant: ['tabular-nums'] },
  actionLink: { fontFamily: fonts.bodyStrong, fontSize: 13, color: colors.volt, paddingHorizontal: space.xs },
  hint: { marginTop: space.sm, fontFamily: fonts.body, fontSize: 12, color: colors.ink3, textAlign: 'center' },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm },
  saveIconBtn: { width: 54, height: 54, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.75 },
  off: { opacity: 0.45 },
});



