import { createSSRApp } from "vue";
import App from "./App.vue";
import "./styles.css";
import {installAccessibility} from './utils/accessibility';

export function createApp() {
  const app = createSSRApp(App);
  // #ifdef H5
  installAccessibility();
  // #endif
  return { app };
}

