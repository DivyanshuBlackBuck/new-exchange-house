import { Stack } from 'expo-router';

/** Every module screen slides in over the tabs. Each screen checks its own permission too. */
export default function MainLayout() {
  return <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }} />;
}
