import React from "react";
import ReactDOM from "react-dom/client";
import { ShowcaseApp } from "./ShowcaseApp";
import { startRoomLighting } from "./lib/roomLighting";
import "./index.css";

startRoomLighting();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ShowcaseApp />
  </React.StrictMode>,
);
