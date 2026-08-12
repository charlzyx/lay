import { registerRootComponent } from "expo";
import { createElement } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import App from "./App";
import { ModeProvider } from "./src/providers/mode-provider";

function Root() {
  return createElement(
    ModeProvider,
    null,
    createElement(SafeAreaProvider, null, createElement(App))
  );
}

registerRootComponent(Root);
