import { Redirect, useLocalSearchParams } from 'expo-router';
/** familyledger://invite?token=… deep link. */
export default function InviteLink() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  return <Redirect href={{ pathname: '/household/accept', params: { token: token ?? '' } }} />;
}
