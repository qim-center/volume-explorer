import { Vector3 } from "three";
import qimPostProcess from "./shaders/qimPostProcess.frag";
export const qimPostProcessFragmentShaderSrc = qimPostProcess;

export const qimPostProcessUniforms = () => ({
  rawImage: { type: "t", value: null as any },
  whitePoint: { type: "f", value: 1.0, },
});
