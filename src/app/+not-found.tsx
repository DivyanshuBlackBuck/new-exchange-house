import { Redirect } from 'expo-router';

/** Unknown links never show a raw error page: send the user to the screen their state allows. */
export default function NotFound() {
  return <Redirect href="/" />;
}
