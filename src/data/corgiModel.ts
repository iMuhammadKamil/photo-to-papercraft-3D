import { DetailLevel, PapercraftModel } from "@/types/papercraft";
import { buildModelFromAnalysis, PRESET_ANALYSES } from "./presets";

export function getCorgiModel(detailLevel: DetailLevel): PapercraftModel {
  return buildModelFromAnalysis(PRESET_ANALYSES.corgi, detailLevel);
}
