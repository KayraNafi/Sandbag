import { Pressable, StyleSheet, View } from 'react-native';
import { feel, Pop } from '@/components/motion';
import { plural } from '@/domain/format';
import { colors, space } from '@/theme';

/** Days trained can't pass seven, so neither can a goal worth setting. */
export const WEEK = [1, 2, 3, 4, 5, 6, 7];

/** Seven days with the goal lit. Tap a day to set it, instead of typing a number. */
export function GoalBars({ goal, onPick }: { goal: number; onPick?: (days: number) => void }) {
  return (
    <View style={styles.bars}>
      {WEEK.map((day) => {
        const bar = <Pop key={`${day}-${day <= goal}`} delay={onPick ? 0 : day * 40}><View style={[styles.bar, day <= goal && styles.barOn, { height: 18 + day * 6 }]} /></Pop>;
        return onPick ? (
          <Pressable
            key={day}
            accessibilityRole="radio"
            accessibilityState={{ checked: goal === day }}
            accessibilityLabel={plural(day, 'day')}
            hitSlop={6}
            onPress={() => { feel.tap(); onPick(day); }}
            style={styles.barCell}
          >
            {bar}
          </Pressable>
        ) : <View key={day} style={styles.barCell}>{bar}</View>;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: space.xs, minHeight: 64 },
  barCell: { flex: 1, justifyContent: 'flex-end' },
  bar: { backgroundColor: colors.surface2, transform: [{ skewX: '-10deg' }] },
  barOn: { backgroundColor: colors.volt },
});
