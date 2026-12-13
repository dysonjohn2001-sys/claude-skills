import { Redirect, useLocalSearchParams } from 'expo-router';
/** familyledger://email-connected?status=… — return from Google/Microsoft consent. */
export default function EmailConnected() {
  const { status, reason } = useLocalSearchParams<{ status?: string; reason?: string }>();
  return <Redirect href={{ pathname: '/email', params: { result: status ?? 'unknown', reason: reason ?? '' } }} />;
}
