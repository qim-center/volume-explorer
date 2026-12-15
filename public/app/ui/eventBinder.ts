import { View3d } from "../../../src";
import { State } from "../../types";
import { densitySliderToView3D } from "../utils/math";
import { hexToRgb01, rgb01ToHex } from "../utils/color";
import { RenderMode } from "../../../src/types";

interface BindPrimaryViewControlsOptions {
  state: State;
  view3D: View3d;
}

interface BindRenderControlsOptions {
  state: State;
  view3D: View3d;
  onSceneChange: (scene: number) => void;
  goToZSlice: (slice: number) => boolean;
  changeRenderMode: (pt: boolean, mp: boolean) => void;
  gammaSliderToImageValues: (sliderValues: [number, number, number]) => [number, number, number];
}

export function bindPrimaryViewControls(options: BindPrimaryViewControlsOptions): void {
  const { state, view3D } = options;

  const rotBtn = document.getElementById("rotBtn");
  rotBtn?.addEventListener("click", () => {
    state.isTurntable = !state.isTurntable;
    view3D.setAutoRotate(state.isTurntable);
  });

  const showBoundsToggle = document.getElementById("showBoundingBox") as HTMLButtonElement | null;
  if (showBoundsToggle) {
    const syncToggle = (): void => {
      showBoundsToggle.setAttribute("aria-checked", String(state.showBoundingBox));
    };
    syncToggle();

    showBoundsToggle.addEventListener("click", () => {
      state.showBoundingBox = !state.showBoundingBox;
      syncToggle();
      view3D.setBoundingBoxColor(state.volume, state.boundingBoxColor);
      view3D.setShowBoundingBox(state.volume, state.showBoundingBox);
    });
  }

  const backgroundSwatch = document.getElementById("backgroundColor") as HTMLButtonElement | null;
  const backgroundPicker = document.getElementById("backgroundColor-input") as HTMLInputElement | null;
  if (backgroundSwatch && backgroundPicker) {
    const applyBackgroundColor = (hex: string): void => {
      state.backgroundColor = hexToRgb01(hex, state.backgroundColor);
      const hexValue = rgb01ToHex(state.backgroundColor);
      backgroundSwatch.style.background = hexValue;
      document.body.style.background = hexValue;
      view3D.setBackgroundColor(state.backgroundColor);
    };

    backgroundSwatch.style.background = rgb01ToHex(state.backgroundColor);
    backgroundPicker.value = rgb01ToHex(state.backgroundColor);

    backgroundSwatch.addEventListener("click", () => {
      // the native popup opens below its input on chromium, so put the (invisible) input just left of the swatch
      const rect = backgroundSwatch.getBoundingClientRect();
      backgroundPicker.style.left = `${rect.left - 250}px`;
      backgroundPicker.style.top = `${rect.top}px`;
      if (backgroundPicker.showPicker) {
        backgroundPicker.showPicker();
      } else {
        backgroundPicker.click();
      }
    });
    backgroundPicker.addEventListener("change", () => {
      applyBackgroundColor(backgroundPicker.value);
    });
  }

  const globalOpacitySlider = document.getElementById("global-opacity-slider") as HTMLInputElement | null;
  const globalOpacityInput = document.getElementById("global-opacity-input") as HTMLInputElement | null;
  if (globalOpacitySlider) {
    const clampPercent = (value: number) => Math.min(100, Math.max(0, Math.round(value)));
    const applyOpacityPercent = (percent: number) => {
      const clampedPercent = clampPercent(percent);
      state.density = clampedPercent;
      globalOpacitySlider.value = `${clampedPercent}`;
      globalOpacitySlider.style.setProperty("--value", `${clampedPercent}`);
      if (globalOpacityInput) {
        globalOpacityInput.value = `${clampedPercent}`;
      }
      view3D.updateDensity(state.volume, densitySliderToView3D(state.density));
    };

    applyOpacityPercent(state.density);

    const onGlobalOpacityInput = () => {
      applyOpacityPercent(globalOpacitySlider.valueAsNumber);
    };

    globalOpacitySlider.addEventListener("input", onGlobalOpacityInput);
    globalOpacitySlider.addEventListener("change", onGlobalOpacityInput);

    if (globalOpacityInput) {
      const onOpacityValueCommit = () => {
        const nextValue = Number.isFinite(globalOpacityInput.valueAsNumber)
          ? globalOpacityInput.valueAsNumber
          : state.density;
        applyOpacityPercent(nextValue);
      };

      globalOpacityInput.addEventListener("change", onOpacityValueCommit);
      globalOpacityInput.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.key === "Enter") {
          onOpacityValueCommit();
        }
      });
    }
  }

  const usePathTracingToggle = document.getElementById("usePathTracing") as HTMLButtonElement | null;
  if (usePathTracingToggle) {
    const syncToggle = (): void => {
      usePathTracingToggle.setAttribute("aria-checked", String(state.isPT));
    };
    syncToggle();

    usePathTracingToggle.addEventListener("click", () => {
      state.isPT = !state.isPT;
      syncToggle();
      view3D.setVolumeRenderMode(state.isPT ? RenderMode.PATHTRACE : RenderMode.RAYMARCH);
    });
  }

  const albedoSaturationSlider = document.getElementById("albedo-saturation-slider") as HTMLInputElement | null;
  const albedoSaturationInput = document.getElementById("albedo-saturation-input") as HTMLInputElement | null;

  if (albedoSaturationSlider) {
    const clamp = (value: number) => Math.max(0.0, Math.min(100.0, value));
    const applyAlbedoSaturation = (albedo: number) => {
      const clampedAlbedoSaturation = clamp(albedo);

      state.albedoSaturation = clampedAlbedoSaturation;
      albedoSaturationSlider.value = `${clampedAlbedoSaturation}`;
      albedoSaturationSlider.style.setProperty("--value", `${clampedAlbedoSaturation}`);
      if (albedoSaturationInput) {
        albedoSaturationInput.value = `${clampedAlbedoSaturation}`;
      }
      view3D.updateAlbedoSaturation(state.volume, clampedAlbedoSaturation / 100.0);
    }
    applyAlbedoSaturation(state.albedoSaturation);

    const onAlbedoSaturationInput = () => {
      applyAlbedoSaturation(albedoSaturationSlider.valueAsNumber);
    };
    
    albedoSaturationSlider.addEventListener("input", onAlbedoSaturationInput);
    albedoSaturationSlider.addEventListener("change", onAlbedoSaturationInput);
    
    if (albedoSaturationInput) {
      const onAlbedoSaturationValueCommit = () => {
        const nextValue = Number.isFinite(albedoSaturationInput.valueAsNumber)
          ? albedoSaturationInput.valueAsNumber
          : state.albedoSaturation;
        applyAlbedoSaturation(nextValue);
      }

      albedoSaturationInput.addEventListener("change", onAlbedoSaturationValueCommit);
      albedoSaturationInput.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.key === "Enter") {
          onAlbedoSaturationValueCommit();
        }
      });
    }
  }

  // Path tracing light: one apply function shared by all light sliders,
  // so each slider only writes its own state field and re-applies the whole light.
  const applyPathTraceLighting = (): void => {
    view3D.updatePathTraceLighting(
      state.volume,
      state.pathTraceLightIntensity / 100.0,
      state.keyLightAzimuth,
      state.keyLightElevation
    );
  };

  const bindLightSlider = (
    sliderId: string,
    inputId: string,
    stateKey: "pathTraceLightIntensity" | "keyLightAzimuth" | "keyLightElevation",
    min: number,
    max: number
  ): void => {
    const slider = document.getElementById(sliderId) as HTMLInputElement | null;
    if (!slider) {
      return;
    }
    const input = document.getElementById(inputId) as HTMLInputElement | null;

    const clamp = (value: number) => Math.max(min, Math.min(max, value));
    const apply = (value: number) => {
      const clamped = clamp(value);
      state[stateKey] = clamped;
      slider.value = `${clamped}`;
      if (input) {
        input.value = `${clamped}`;
      }
      applyPathTraceLighting();
    };
    apply(state[stateKey]);

    const onSliderInput = () => apply(slider.valueAsNumber);
    slider.addEventListener("input", onSliderInput);
    slider.addEventListener("change", onSliderInput);

    if (input) {
      const onValueCommit = () => {
        const nextValue = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : state[stateKey];
        apply(nextValue);
      };
      input.addEventListener("change", onValueCommit);
      input.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.key === "Enter") {
          onValueCommit();
        }
      });
    }
  };

  bindLightSlider("key-light-slider", "key-light-input", "pathTraceLightIntensity", 0, 100);
  bindLightSlider("light-azimuth-slider", "light-azimuth-input", "keyLightAzimuth", 0, 360);
  bindLightSlider("light-elevation-slider", "light-elevation-input", "keyLightElevation", -90, 90);
}

export function bindRenderControls(options: BindRenderControlsOptions): void {
  const { state, view3D, onSceneChange, goToZSlice, changeRenderMode, gammaSliderToImageValues } = options;

  const flipXBtn = document.getElementById("flipXBtn");
  flipXBtn?.addEventListener("click", () => {
    state.flipX *= -1;
    view3D.setFlipVolume(state.volume, state.flipX as -1 | 1, state.flipY, state.flipZ);
  });
  const flipYBtn = document.getElementById("flipYBtn");
  flipYBtn?.addEventListener("click", () => {
    state.flipY *= -1;
    view3D.setFlipVolume(state.volume, state.flipX, state.flipY as -1 | 1, state.flipZ);
  });
  const flipZBtn = document.getElementById("flipZBtn");
  flipZBtn?.addEventListener("click", () => {
    state.flipZ *= -1;
    view3D.setFlipVolume(state.volume, state.flipX, state.flipY, state.flipZ as -1 | 1);
  });

  const sceneInput = document.getElementById("sceneValue") as HTMLInputElement;
  sceneInput?.addEventListener("change", () => {
    onSceneChange(sceneInput.valueAsNumber);
  });

  const zforwardBtn = document.getElementById("zforwardBtn");
  const zbackBtn = document.getElementById("zbackBtn");
  const zSlider = document.getElementById("zSlider") as HTMLInputElement;
  const zInput = document.getElementById("zValue") as HTMLInputElement;
  zforwardBtn?.addEventListener("click", () => {
    goToZSlice(zSlider?.valueAsNumber + 1);
  });
  zbackBtn?.addEventListener("click", () => {
    goToZSlice(zSlider?.valueAsNumber - 1);
  });
  zSlider?.addEventListener("change", () => {
    goToZSlice(zSlider?.valueAsNumber);
  });
  zInput?.addEventListener("change", () => {
    goToZSlice(zInput?.valueAsNumber);
  });

  const alignBtn = document.getElementById("xfBtn");
  alignBtn?.addEventListener("click", () => {
    state.isAligned = !state.isAligned;
    view3D.setVolumeTranslation(state.volume, state.isAligned ? state.volume.getTranslation() : [0, 0, 0]);
    view3D.setVolumeRotation(state.volume, state.isAligned ? state.volume.getRotation() : [0, 0, 0]);
  });
  const resetCamBtn = document.getElementById("resetCamBtn");
  resetCamBtn?.addEventListener("click", () => {
    view3D.resetCamera();
  });
  const counterSpan = document.getElementById("counter");
  if (counterSpan) {
    view3D.setRenderUpdateListener((count) => {
      counterSpan.innerHTML = "" + count;
    });
  }

  const renderModeSelect = document.getElementById("renderMode") as HTMLSelectElement | null;
  renderModeSelect?.addEventListener("change", () => {
    const value = renderModeSelect.value;
    if (value === "PT") {
      if (view3D.hasWebGL2()) {
        changeRenderMode(true, false);
      }
    } else if (value === "MP") {
      changeRenderMode(false, true);
    } else {
      changeRenderMode(false, false);
    }
  });

  const interpolateBtn = document.getElementById("interpolateBtn");
  interpolateBtn?.addEventListener("click", () => {
    state.interpolationActive = !state.interpolationActive;
    view3D.setInterpolationEnabled(state.volume, state.interpolationActive);
  });

  const gammaMin = document.getElementById("gammaMin") as HTMLInputElement;
  const gammaMax = document.getElementById("gammaMax") as HTMLInputElement;
  const gammaScale = document.getElementById("gammaScale") as HTMLInputElement;
  const applyGamma = () => {
    const g = gammaSliderToImageValues([gammaMin.valueAsNumber, gammaScale.valueAsNumber, gammaMax.valueAsNumber]);
    view3D.setGamma(state.volume, g[0], g[1], g[2]);
  };
  gammaMin?.addEventListener("change", applyGamma);
  gammaMin?.addEventListener("input", applyGamma);
  gammaMax?.addEventListener("change", applyGamma);
  gammaMax?.addEventListener("input", applyGamma);
  gammaScale?.addEventListener("change", applyGamma);
  gammaScale?.addEventListener("input", applyGamma);
}
