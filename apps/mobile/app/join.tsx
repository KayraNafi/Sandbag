import { Redirect, useLocalSearchParams } from 'expo-router';
import { useSession } from '@/auth/session';

/** Landing route for clickable invite links (/join?code=XXXX). Works signed in or out. */
export default function Join() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const status = useSession((state) => state.status);
  if (status === 'loading') return null;
  const query = code ? `?code=${encodeURIComponent(code.trim())}` : '';
  if (status === 'signedIn') return <Redirect href={`/invites${query}`} />;
  return <Redirect href={`/(auth)/sign-up${query}`} />;
}
