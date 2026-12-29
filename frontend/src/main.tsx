import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { startRoomLighting } from "./lib/roomLighting";
import "./index.css";

startRoomLighting();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
