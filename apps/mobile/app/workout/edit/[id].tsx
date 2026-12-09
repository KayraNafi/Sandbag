import { keepSupersets, type SavedExercise } from '@sandbag/shared';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { DragList } from '@/components/DragList';
import { LiftPicker } from '@/components/LiftPicker';
import { SupersetList } from '@/components/Superset';
import { Button, Card, Chip, Field, Muted, NumberField, Row, Screen } from '@/components/ui';
import { leave } from '@/nav';
import { createSaved, updateSaved } from '@/data/actions';
import { useData } from '@/data/store';
import { colors, fonts } from '@/theme';

const NAME_MAX = 40;

function reorder<T>(items: T[], from: number, to: number): T[] {
  if (from === to) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (!moved) return items;
  next.splice(to, 0, moved);
  return next;
}

export default function EditSavedWorkout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const existing = useData((state) => (id && id !== 'new' ? state.saved[id] : undefined));
  const [name, setName] = useState(existing?.name ?? '');
  const [exercises, setExercises] = useState<SavedExercise[]>(existing?.exercises ?? []);
  const [picking, setPicking] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [error, setError] = useState<string>();

  const addMany = (names: string[]) => {
    setExercises((current) => [
      ...current,
      ...names.map((exerciseName): SavedExercise => ({ name: exerciseName, kind: 'strength', sets: null, reps: null })),
    ]);
    setPicking(false);
  };
  const change = (index: number, changes: Partial<SavedExercise>) =>
    setExercises((current) => current.map((item, position) => (position === index ? { ...item, ...changes } : item)));

  const save = () => {
    if (!name.trim()) {
      setError('Give it a name. “Upper” will do.');
      return;
    }
    if (existing) updateSaved(existing, { name, exercises });
    else createSaved(name, exercises);
    leave();
  };

  return (
    <Screen padTop={false} footer={<Button title="Save workout" onPress={save} />}>
      <Field label="Name" placeholder="Upper" maxLength={NAME_MAX} value={name} onChangeText={setName} error={error} />
      {exercises.length ? (
        <Row style={styles.toolbar}>
          <Muted style={styles.flex}>
            {reordering ? 'Drag the handles to reorder.' : 'Your latest numbers load automatically.'}
          </Muted>
          {exercises.length > 1 ? (
            <Chip title={reordering ? 'Done' : 'Reorder'} active={reordering} onPress={() => setReordering((v) => !v)} />
          ) : null}
        </Row>
      ) : null}
      {reordering ? (
        <DragList
          items={exercises}
          keyOf={(exercise) => `${exercise.name}-${exercises.indexOf(exercise)}`}
          label={(exercise) => exercise.name}
          onMove={(from, to) => setExercises((current) => reorder(current, from, to))}
          renderItem={(exercise) => (
            <Card>
              <Text style={styles.name}>{exercise.name}</Text>
            </Card>
          )}
        />
      ) : (
        <SupersetList items={exercises} keyOf={(exercise) => `${exercise.name}-${exercises.indexOf(exercise)}`} onLink={(at, on) => change(at, { supersetWithNext: on || undefined })}>{(exercise) => {
          const index = exercises.indexOf(exercise);
          return (
            <Card>
              <Row>
                <Text style={styles.name}>{exercise.name}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${exercise.name}`} onPress={() => setExercises((current) => keepSupersets(current, (item) => item !== exercise))} style={styles.icon}><Text style={styles.remove}>×</Text></Pressable>
              </Row>
              <Row style={styles.wrap}>
                <Chip title="Weight" active={exercise.kind === 'strength'} onPress={() => change(index, { kind: 'strength' })} />
                <Chip title="Time" active={exercise.kind === 'time'} onPress={() => change(index, { kind: 'time' })} />
              </Row>
              {exercise.kind === 'strength' ? (
                <Row>
                  <NumberField label="Sets" decimals={false} value={exercise.sets} max={1000} onChange={(sets) => change(index, { sets })} />
                  <NumberField label="Reps" decimals={false} value={exercise.reps} max={1000} onChange={(reps) => change(index, { reps })} />
                </Row>
              ) : null}
            </Card>
          );
        }}</SupersetList>
      )}
      {!reordering ? <Button title="Add exercises" variant="ghost" onPress={() => setPicking(true)} /> : null}
      <LiftPicker visible={picking} onClose={() => setPicking(false)} exclude={exercises.map((item) => item.name)} onPickMany={addMany} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  toolbar: { alignItems: 'center' },
  name: { flex: 1, fontFamily: fonts.bodyStrong, fontSize: 16, color: colors.ink },
  icon: { width: 44, height: 44, borderRadius: 10, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  remove: { color: colors.danger, fontSize: 22 },
  wrap: { flexWrap: 'wrap' },
});
