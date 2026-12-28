import type { JSX } from "react";
import type { Screen } from "../../../../../../shared/estate-will.mjs";
import { Assets, Basics, Executors, Inherits, Instructions } from "./steps-a";
import { Bequest, Relatives, Review, Shares } from "./steps-b";
import type { StepProps } from "./WillBuilder";

type StepComp = ((p: StepProps) => JSX.Element) & { Side?: (p: StepProps) => JSX.Element };

export const SCREENS: Record<Screen, StepComp> = {
  basics: Basics, executors: Executors, assets: Assets, inherits: Inherits,
  relatives: Relatives, shares: Shares, bequest: Bequest, instructions: Instructions, review: Review,
};
