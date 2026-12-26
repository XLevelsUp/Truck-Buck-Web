"use client";

import dynamic from "next/dynamic";

/**
 * The advisor sits below the truck list, so its form code loads apart from the
 * page's own scripts. The form is still in the server HTML, so nothing jumps.
 */
export const TruckAdvisor = dynamic(() =>
  import("./truck-advisor").then((module) => module.TruckAdvisor),
);
