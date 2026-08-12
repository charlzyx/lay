import { registerRootComponent } from "expo";
import { createElement } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import App from "./App";
import { ModeProvider } from "./src/providers/mode-provider";

function Root() {
  return createElement(
    GestureHandlerRootView,
    { style: { flex: 1 } },
    createElement(
      ModeProvider,
      null,
      createElement(SafeAreaProvider, null, createElement(App))
    )
  );
}

registerRootComponent(Root);
