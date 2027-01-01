import { createRoot } from "react-dom/client";

import "./kit/bedrockui.css";
import "./app.css";
import { App } from "./app";
import { watchTheme } from "./theme";

watchTheme();
createRoot(document.getElementById("root")!).render(<App />);
