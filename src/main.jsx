import { createRoot } from "react-dom/client";
import { ConfigError } from "./components/ConfigError.jsx";
import { getMissingEnvVars } from "./config/env.js";
import "./styles/index.css";

const root = createRoot(document.getElementById("root"));
const missing = getMissingEnvVars(import.meta.env);

if (missing.length > 0) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  root.render(<ConfigError missing={missing} />);
} else {
  // Loaded only once the configuration is known to be present: importing the
  // app initialises Firebase, which throws without an API key.
  import("./app/App.jsx").then(({ default: App }) => root.render(<App />));
}
