# Expo Bottom Tab Bar options

## Sources

- Expo Router native tabs: <https://docs.expo.dev/router/advanced/native-tabs/>. Native tabs are alpha and require Expo Router file layouts.
- Expo BlurView: <https://docs.expo.dev/versions/v57.0.0/sdk/blur-view/>. SDK 57 supports Android, iOS, web, and Expo Go. Android blur uses `BlurTargetView`; dynamic content must render before `BlurView`.
- React Navigation Bottom Tabs: <https://reactnavigation.org/docs/bottom-tab-navigator/>. Stable JavaScript tabs support a custom `tabBar` and custom background.
- React Navigation Native Bottom Tabs: <https://reactnavigation.org/docs/native-bottom-tab-navigator/>. Native implementation has platform constraints and an unstable API.

## Decision

Keep Lay's state-driven navigation. `App.tsx` switches the mounted content from `nav.page` and `stateApi.page`; adopting Expo Router or React Navigation only for the bottom bar would require a navigation-architecture migration with no user-facing benefit.

The final tab bar is a dependency-free custom floating text control. It preserves the existing state API, chat-open behavior, R22 rounded corners, and transparent overlay while intentionally avoiding blur, icons, shadows, router migration, and extra native dependencies.