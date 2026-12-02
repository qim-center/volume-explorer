// fonts are bundled (not loaded from a CDN) so the app works on offline/restricted networks
import "@fontsource/geist/400.css";
import "@fontsource/geist/500.css";
import "@fontsource/geist/600.css";
import "@fontsource/geist-mono/400.css";
import { Color, Vector3 } from "three";
import GUI from "lil-gui";

import { colormaps as colorizercolormaps, features as colorizerfeatures } from "./colorizer";
import {
  Histogram,
  ImageInfo,
  IVolumeLoader,
  LoadSpec,
  Lut,
  View3d,
  Volume,
  RENDERMODE_PATHTRACE,
  RENDERMODE_RAYMARCH,
  VolumeFileFormat,
  ViewportCorner,
} from "../src";
import { TestDataSpec } from "./types";
import VolumeLoaderContext from "../src/workers/VolumeLoaderContext";
import { DATARANGE_UINT8, ColorizeFeature } from "../src/types";
import FileSaver from "../src/FileSaver";
import {
  CameraMode,
  CROP_AXES,
  CropAxis,
  cropAxisStateKeys,
  createHistogramSelection,
  createLinearHistogramOpacityPoints,
  createInitialState,
  DEFAULT_TEST_DATA,
} from "./app/state/stateService";
import { buildViewLink, Range, readUrlParams, ScaleParam, updateAddressBar, ViewParams } from "./app/state/urlState";
import { createCropSliceManager } from "./app/crop/cropSliceManager";
import { createTimeController } from "./app/time/timeController";
import { exportCroppedVolumeToTiff } from "./app/export/cropExport";
import { getSourceLoadErrorMessage, SCALE_TOO_LARGE_MESSAGE } from "./app/errors/errorHandling";
import {
  removeFolderByName as removeAdvancedGuiFolderByName,
  setupAdvancedGui,
  updateChannelIsovalueRange,
} from "./app/gui/advancedGuiBuilder";
import { bindRenderControls, bindPrimaryViewControls } from "./app/ui/eventBinder";
import { setupRangeFillSync } from "./app/ui/sliderFill";
import { getAppUiElements } from "./app/ui/elementRegistry";
import { setupExportMenu } from "./app/ui/exportMenu";
import { setupImportMenu } from "./app/ui/importMenu";
import { setupPanelCollapse } from "./app/ui/panelCollapse";
import { setupScaleSelect } from "./app/ui/scaleSelect";
import { setupViewMode } from "./app/ui/viewMode";
import { createHistogramController } from "./app/histogram/histogramController";
import { createColormapController } from "./app/colormap/colormapController";
import { createLoaderOrchestration } from "./app/loaders/loaderOrchestration";
import { hexToRgb01, rgb01ToHex } from "./app/utils/color";
import {
  densitySliderToView3D,
  gammaSliderToImageValues,
  histogramBinToLut,
  histogramValueToLut,
  lutToHistogramValue,
} from "./app/utils/math";
import { inferVolumeFileFormat } from "./app/utils/source";
import { pathToFileType } from "../src/loaders/index";

const CACHE_MAX_SIZE = 1_000_000_000;
const DEFAULT_CONCURRENCY_LIMIT = 8;
const PREFETCH_CONCURRENCY_LIMIT = 3;
const PREFETCH_DISTANCE: [number, number, number, number] = [5, 5, 5, 5];
const MAX_PREFETCH_CHUNKS = 25;

// histogram percentiles of the automatic transparency range set when data arrives
const AUTO_LUT_MIN_PERCENTILE = 0.5;
const AUTO_LUT_MAX_PERCENTILE = 0.983;

const TEST_DATA = DEFAULT_TEST_DATA as Record<string, TestDataSpec>;

// URL parameters are parsed at start
const urlParams = readUrlParams();
// view settings from a shared link, applied at start
let pendingView: ViewParams | null = Object.keys(urlParams.view).length ? urlParams.view : null;
let waitingToPlay = urlParams.launch.play ?? false;

let view3D: View3d;

function setVolumeLoading(isLoading: boolean) {
  const overlay = document.getElementById("volume-loading-overlay") as HTMLElement | null;
  if (overlay) {
    overlay.classList.toggle("is-visible", isLoading);
    overlay.setAttribute("aria-hidden", isLoading ? "false" : "true");
  }
}

function showNote(id: string, messageId: string, text: string | null) {
  const note = document.getElementById(id);
  const message = document.getElementById(messageId);
  if (!note || !message) {
    return;
  }
  if (text) {
    message.textContent = text;
    note.hidden = false;
  } else {
    note.hidden = true;
    message.textContent = "";
  }
}

declare const APP_VERSION: string; // injected by Vite (package.json version)

function syncVersionBadge(): void {
  const versionEl = document.getElementById("version-badge-version");
  if (versionEl) {
    versionEl.textContent = `v${APP_VERSION}`;
  }
}

function setUiNote(warning?: string) {
  showNote("error-note", "error-note-message", warning ?? null);
}

function setUiInfo(message?: string, options: { code?: string; action?: { label: string; onClick: () => void } } = {}) {
  const { code, action } = options;
  showNote("info-note", "info-note-message", message ?? null);
  const codeValue = document.getElementById("info-note-code");
  const copyButton = document.getElementById("info-note-copy");
  if (codeValue && copyButton) {
    copyButton.hidden = !code;
    codeValue.textContent = code ?? "";
    if (code) {
      resetCopyButton(copyButton);
    }
  }
  const button = document.getElementById("info-note-action");
  if (button) {
    button.hidden = !action;
    button.textContent = action?.label ?? "";
    button.onclick = action
      ? () => {
          setUiInfo();
          action.onClick();
        }
      : null;
  }
}

// Clipboard helper: the Clipboard API, with an execCommand fallback for
// non-secure (http) contexts — the same mechanism as the qim platform.
function copyText(text: string): Promise<void> {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-1000px";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    if (ok) {
      resolve();
    } else {
      reject(new Error("copy failed"));
    }
  });
}

const COPY_FEEDBACK_MS = 1600;
let copyButtonTimer: ReturnType<typeof setTimeout> | undefined;

// Clear the copy button's feedback state back to the idle "copy" icon.
function resetCopyButton(button: HTMLElement) {
  if (copyButtonTimer) {
    clearTimeout(copyButtonTimer);
    copyButtonTimer = undefined;
  }
  button.classList.remove("is-copied", "is-error");
  button.removeAttribute("title");
  button.setAttribute("aria-label", "Copy value");
}

// The single "copy value" button in the info modal: copies its value and swaps
// the icon to a check (or a red cross, with a hint, on failure) for feedback.
// The state classes drive the CSS in styles.css (.copy-btn).
function setupCopyButton() {
  const button = document.getElementById("info-note-copy");
  const valueEl = document.getElementById("info-note-code");
  if (!button || !valueEl) {
    return;
  }
  button.addEventListener("click", () => {
    const value = valueEl.textContent ?? "";
    if (copyButtonTimer) {
      clearTimeout(copyButtonTimer);
      copyButtonTimer = undefined;
    }
    button.classList.remove("is-copied", "is-error");
    button.removeAttribute("title");
    button.setAttribute("aria-label", "Copy value");
    copyText(value)
      .then(() => {
        button.classList.add("is-copied");
        button.setAttribute("aria-label", "Copied to clipboard");
      })
      .catch(() => {
        button.classList.add("is-error");
        button.title = "Copy failed. Select the value and copy it manually.";
        button.setAttribute("aria-label", "Copy failed");
      })
      .finally(() => {
        copyButtonTimer = setTimeout(() => {
          resetCopyButton(button);
          copyButtonTimer = undefined;
        }, COPY_FEEDBACK_MS);
      });
  });
}

const describeLocal = (name: string, shape?: number[]): string =>
  shape ? `${name} (${shape.join(" × ")} voxels)` : name;

// every view parameter needs a label here, so the window summary of what is being copied lists everything 
const VIEW_LABELS: { [K in keyof Required<ViewParams>]: (value: NonNullable<ViewParams[K]>) => string } = {
  view: (mode) => `${mode === "ORTHO" ? "Ortho" : mode} view`,
  slice: (slice) => `Slice ${slice.join(", ")}`,
  crop: (crop) => `Crop ${crop.map(([lo, hi], i) => `${"xyz"[i]} ${lo}–${hi}`).join(", ")}`,
  cam: () => "Camera position",
  colormap: (name) => `Colormap ${name}`,
  invert: (invert) => (invert ? "Colormap inverted" : "Colormap not inverted"),
  cmrange: ([lo, hi]) => `Colormap range ${lo}–${hi}`,
  cmlock: (lock) => (lock ? "Colormap range locked" : "Colormap range unlocked"),
  transparency: (points) => `Transparency curve (${points.length} points)`,
  opacity: (opacity) => `Opacity ${opacity}%`,
  grid: (grid) => (grid ? "Grid shown" : "Grid hidden"),
  bg: (color) => `Background ${color}`,
  time: (time) => `Time step ${time}`,
};

const toBullets = (items: string[]): string => items.map((item) => `• ${item}`).join("\n");

function describeView(view: ViewParams): string[] {
  return (Object.keys(VIEW_LABELS) as (keyof ViewParams)[])
    .filter((key) => view[key] !== undefined)
    .map((key) => (VIEW_LABELS[key] as (value: unknown) => string)(view[key]));
}

const myState = createInitialState();

const MAX_ACTIVE_REQUESTS = urlParams.launch.maxActiveRequests ?? DEFAULT_CONCURRENCY_LIMIT;

const loaderContext = new VolumeLoaderContext(CACHE_MAX_SIZE, MAX_ACTIVE_REQUESTS, PREFETCH_CONCURRENCY_LIMIT);

const histogramSelection = createHistogramSelection();
let histogramController: ReturnType<typeof createHistogramController> | null = null;
let colormapController: ReturnType<typeof createColormapController> | null = null;
const cropSliceManager = createCropSliceManager({
  state: myState,
  getView3D: () => view3D,
  goToZSlice,
  onCropRegionApplied: () => {
    syncCropHandlesFromState();
    updateOmeZarrScaleSelect(myState.volume);
  },
  onInfo: (message, code) => setUiInfo(message, { code }),
});
const timeController = createTimeController({
  state: myState,
  getView3D: () => view3D,
  setSyncMultichannelLoading,
});

function applyCropRegionFromState() {
  cropSliceManager.applyCropRegionFromState();
}

function getCropRegionFromState() {
  return {
    xmin: myState.cropXmin,
    xmax: myState.cropXmax,
    ymin: myState.cropYmin,
    ymax: myState.cropYmax,
    zmin: myState.cropZmin,
    zmax: myState.cropZmax,
  };
}

// exports the enabled channels at the loaded scale level, regardless of view mode
function exportCroppedVolume() {
  const channelIndices = myState.channelGui.flatMap((channel, index) => (channel.enabled ? [index] : []));
  const crop = {
    x: cropSliceManager.getCropAxisBounds("x"),
    y: cropSliceManager.getCropAxisBounds("y"),
    z: cropSliceManager.getCropAxisBounds("z"),
  };
  try {
    const { blob, fileName } = exportCroppedVolumeToTiff(myState.volume, channelIndices, crop);
    FileSaver.save(blob, fileName);
  } catch (error) {
    setUiNote(error instanceof Error ? error.message : String(error));
  }
}

function syncCropHandlesFromState() {
  if (view3D) {
    view3D.setCropHandlesRegion(getCropRegionFromState());
  }
}

function remapSliceIndicesForRescaledVolume(volume: Volume) {
  cropSliceManager.remapSliceIndicesForRescaledVolume(volume);
}

function resetSliceIndicesForVolume(volume: Volume) {
  cropSliceManager.resetSliceIndicesForVolume(volume);
}

let cropHandlesToggleOn = false;
let currentCameraMode: CameraMode = "3D";

function updateCropHandlesEnabled() {
  if (!view3D) {
    return;
  }
  const enabled = cropHandlesToggleOn && currentCameraMode === "3D";
  view3D.setCropHandlesEnabled(enabled);
  if (enabled) {
    syncCropHandlesFromState();
  }
}

function setActiveSliceMode(mode: CameraMode) {
  cropSliceManager.setActiveSliceMode(mode);
  currentCameraMode = mode;
  updateCropHandlesEnabled();
}

function setupCropControls() {
  cropSliceManager.setupCropControls();
}

function setupSliceSelectorControls() {
  cropSliceManager.setupSliceSelectorControls();
}

function syncCropInputsFromState() {
  cropSliceManager.syncCropInputsFromState();
}

function updateSliceSelectorUI() {
  cropSliceManager.updateSliceSelectorUI();
}

function updateZSliceUI(volume: Volume) {
  cropSliceManager.updateZSliceUI(volume);
}
// controlPoints is array of [{offset:number, color:cssstring}]
// where offset is a value from 0.0 to 1.0, and color is a string encoding a css color value.
// first and last control points should be at offsets 0 and 1
// TODO: what if offsets 0 and 1 are not provided?
// makeColorGradient([
//    {offset:0, color:"black"},
//    {offset:0.2, color:"black"},
//    {offset:0.25, color:"red"},
//    {offset:0.5, color:"orange"}
//    {offset:1.0, color:"yellow"}
//]);
/*
function makeColorGradient(controlPoints) {
  const c = document.createElement("canvas");
  c.style.height = 1;
  c.style.width = 256;
  c.height = 1;
  c.width = 256;

  const ctx = c.getContext("2d");
  const grd = ctx.createLinearGradient(0, 0, 255, 0);
  if (!controlPoints.length || controlPoints.length < 1) {
    console.log("warning: bad control points submitted to makeColorGradient; reverting to linear greyscale gradient");
    grd.addColorStop(0, "black");
    grd.addColorStop(1, "white");
  } else {
    // what if none at 0 and none at 1?
    for (let i = 0; i < controlPoints.length; ++i) {
      grd.addColorStop(controlPoints[i].offset, controlPoints[i].color);
    }
  }

  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 256, 1);
  const imgData = ctx.getImageData(0, 0, 256, 1);
  // console.log(imgData.data);
  return imgData.data;
}
*/
function initLights() {
  myState.lights[0].mColorTop = new Vector3(
    (myState.skyTopColor[0] / 255.0) * myState.skyTopIntensity,
    (myState.skyTopColor[1] / 255.0) * myState.skyTopIntensity,
    (myState.skyTopColor[2] / 255.0) * myState.skyTopIntensity
  );
  myState.lights[0].mColorMiddle = new Vector3(
    (myState.skyMidColor[0] / 255.0) * myState.skyMidIntensity,
    (myState.skyMidColor[1] / 255.0) * myState.skyMidIntensity,
    (myState.skyMidColor[2] / 255.0) * myState.skyMidIntensity
  );
  myState.lights[0].mColorBottom = new Vector3(
    (myState.skyBotColor[0] / 255.0) * myState.skyBotIntensity,
    (myState.skyBotColor[1] / 255.0) * myState.skyBotIntensity,
    (myState.skyBotColor[2] / 255.0) * myState.skyBotIntensity
  );
  myState.lights[1].mTheta = (myState.lightTheta * Math.PI) / 180.0;
  myState.lights[1].mPhi = (myState.lightPhi * Math.PI) / 180.0;
  myState.lights[1].mColor = new Vector3(
    (myState.lightColor[0] / 255.0) * myState.lightIntensity,
    (myState.lightColor[1] / 255.0) * myState.lightIntensity,
    (myState.lightColor[2] / 255.0) * myState.lightIntensity
  );
  view3D.updateLights(myState.lights);
}

function setInitialRenderMode() {
  if (myState.isPT && myState.isMP) {
    myState.isMP = false;
  }
  view3D.setVolumeRenderMode(myState.isPT ? RENDERMODE_PATHTRACE : RENDERMODE_RAYMARCH);
  view3D.setMaxProjectMode(myState.volume, myState.isMP);
}

let gui: GUI;

function setupGui(container: HTMLElement) {
  gui = setupAdvancedGui({
    container,
    state: myState,
    view3D,
    densitySliderToView3D,
    onInitLights: initLights,
  });
}

function removeFolderByName(name: string) {
  if (!gui) {
    return;
  }
  removeAdvancedGuiFolderByName(gui, name);
}

function updateScenesUI() {
  const maxSceneIndex = myState.loader.length - 1;
  const sceneInput = document.getElementById("sceneValue") as HTMLInputElement;
  sceneInput.max = `${maxSceneIndex}`;
  sceneInput.value = `${Math.min(myState.scene, maxSceneIndex)}`;
}

let scaleSelectApi: ReturnType<typeof setupScaleSelect> | null = null;

function updateOmeZarrScaleSelect(volume: Volume) {
  scaleSelectApi?.rebuild(volume);
}

function updateChannelUI(vol: Volume, channelIndex: number) {
  if (!gui) {
    return;
  }
  updateChannelIsovalueRange(gui, vol, channelIndex);
}

function showChannelUI(volume: Volume) {
  if (myState && myState.channelFolderNames) {
    for (let i = 0; i < myState.channelFolderNames.length; ++i) {
      removeFolderByName(myState.channelFolderNames[i]);
    }
  }

  const nChannels = volume.imageInfo.numChannels;
  const channelNames = volume.imageInfo.channelNames;

  myState.channelGui = [];

  myState.channelFolderNames = [];
  for (let i = 0; i < nChannels; ++i) {
    myState.channelGui.push({
      colorD: [255, 255, 255] as [number, number, number],
      colorS: [0, 0, 0],
      colorE: [0, 0, 0],
      window: 1.0,
      level: 0.5,
      glossiness: 0.0,
      isovalue: 128, // actual intensity value
      isosurface: false,
      // first 3 channels for starters
      enabled: i < 3,
      reset: (function (j) {
        return function () {
          const lut = new Lut().createFullRange();
          volume.setLut(j, lut);
          applyColormapToChannel(volume, j);
          view3D.updateLuts(volume);
          if (j === 0) {
            const hist = volume.getHistogram(j) as any;
            const bins = hist?.bins ?? hist?.histogram;
            const maxBin = bins ? bins.length : 0;
            histogramSelection.points = createLinearHistogramOpacityPoints(0, maxBin);
            drawHistogramFromVolume(volume, 0);
          }
        };
      })(i),
      // this doesn't give good results currently but is an example of a per-channel button callback
      autoIJ: (function (j) {
        return function () {
          const [hmin, hmax] = volume.getHistogram(j).findAutoIJBins();
          const lut = new Lut().createFromMinMax(
            scaleHistogramBinToLut(volume, j, hmin),
            scaleHistogramBinToLut(volume, j, hmax)
          );
          volume.setLut(j, lut);
          applyColormapToChannel(volume, j);
          view3D.updateLuts(volume);
          if (j === 0) {
            histogramSelection.points = createLinearHistogramOpacityPoints(hmin, hmax);
            drawHistogramFromVolume(volume, 0);
          }
        };
      })(i),
      // this doesn't give good results currently but is an example of a per-channel button callback
      auto0: (function (j) {
        return function () {
          const [b, e] = volume.getHistogram(j).findAutoMinMax();
          const lut = new Lut().createFromMinMax(
            scaleHistogramBinToLut(volume, j, b),
            scaleHistogramBinToLut(volume, j, e)
          );
          volume.setLut(j, lut);
          applyColormapToChannel(volume, j);
          view3D.updateLuts(volume);
          if (j === 0) {
            histogramSelection.points = createLinearHistogramOpacityPoints(b, e);
            drawHistogramFromVolume(volume, 0);
          }
        };
      })(i),
      // this doesn't give good results currently but is an example of a per-channel button callback
      bestFit: (function (j) {
        return function () {
          const [hmin, hmax] = volume.getHistogram(j).findBestFitBins();
          const lut = new Lut().createFromMinMax(
            scaleHistogramBinToLut(volume, j, hmin),
            scaleHistogramBinToLut(volume, j, hmax)
          );
          volume.setLut(j, lut);
          applyColormapToChannel(volume, j);
          view3D.updateLuts(volume);
          if (j === 0) {
            histogramSelection.points = createLinearHistogramOpacityPoints(hmin, hmax);
            drawHistogramFromVolume(volume, 0);
          }
        };
      })(i),
      // eslint-disable-next-line @typescript-eslint/naming-convention
      pct50_98: (function (j) {
        return function () {
          const hmin = volume.getHistogram(j).findBinOfPercentile(0.5);
          const hmax = volume.getHistogram(j).findBinOfPercentile(0.983);
          const lut = new Lut().createFromMinMax(
            scaleHistogramBinToLut(volume, j, hmin),
            scaleHistogramBinToLut(volume, j, hmax)
          );
          volume.setLut(j, lut);
          applyColormapToChannel(volume, j);
          view3D.updateLuts(volume);
          if (j === 0) {
            histogramSelection.points = createLinearHistogramOpacityPoints(hmin, hmax);
            drawHistogramFromVolume(volume, 0);
          }
        };
      })(i),
      colorizeEnabled: false,
      colorize: (function (j) {
        return function () {
          const lut = new Lut().createLabelColors(volume.getHistogram(j));
          volume.setColorPalette(j, lut.lut);
          myState.channelGui[j].colorizeEnabled = !myState.channelGui[j].colorizeEnabled;
          if (myState.channelGui[j].colorizeEnabled) {
            volume.setColorPaletteAlpha(j, myState.channelGui[j].colorizeAlpha);
          } else {
            applyColormapToChannel(volume, j);
          }

          view3D.updateLuts(volume);
        };
      })(i),
      colorizeAlpha: 0.0,
    });
    const f = gui.addFolder("Channel " + channelNames[i]);
    if (i > 0) {
      f.close();
    }
    myState.channelFolderNames.push("Channel " + channelNames[i]);
    f.add(myState.channelGui[i], "enabled").onChange(
      (function (j) {
        return function (value) {
          view3D.setVolumeChannelEnabled(volume, j, value ? true : false);
          view3D.updateActiveChannels(volume);
        };
      })(i)
    );
    f.add(myState.channelGui[i], "isosurface").onChange(
      (function (j) {
        return function (value) {
          view3D.setVolumeChannelOptions(volume, j, { isosurfaceEnabled: value });
        };
      })(i)
    );
    f.add(myState.channelGui[i], "isovalue")
      .max(255)
      .min(0)
      .step(1)
      .onChange(
        (function (j) {
          return function (value) {
            view3D.setVolumeChannelOptions(volume, j, { isovalue: value });
          };
        })(i)
      );

    f.addColor(myState.channelGui[i], "colorD", 255)
      .name("Diffuse")
      .onChange(
        (function (j) {
          return function () {
            view3D.updateChannelMaterial(
              volume,
              j,
              myState.channelGui[j].colorD,
              myState.channelGui[j].colorS,
              myState.channelGui[j].colorE,
              myState.channelGui[j].glossiness
            );
            view3D.updateMaterial(volume);
          };
        })(i)
      );
    f.addColor(myState.channelGui[i], "colorS", 255)
      .name("Specular")
      .onChange(
        (function (j) {
          return function () {
            view3D.updateChannelMaterial(
              volume,
              j,
              myState.channelGui[j].colorD,
              myState.channelGui[j].colorS,
              myState.channelGui[j].colorE,
              myState.channelGui[j].glossiness
            );
            view3D.updateMaterial(volume);
          };
        })(i)
      );
    f.addColor(myState.channelGui[i], "colorE", 255)
      .name("Emissive")
      .onChange(
        (function (j) {
          return function () {
            view3D.updateChannelMaterial(
              volume,
              j,
              myState.channelGui[j].colorD,
              myState.channelGui[j].colorS,
              myState.channelGui[j].colorE,
              myState.channelGui[j].glossiness
            );
            view3D.updateMaterial(volume);
          };
        })(i)
      );
    f.add(myState.channelGui[i], "window")
      .max(1.0)
      .min(0.0)
      .step(0.001)
      .onChange(
        (function (j) {
          return function (value) {
            const hwindow = value;
            const hlevel = myState.channelGui[j].level;
            const lut = new Lut().createFromWindowLevel(hwindow, hlevel);
            volume.setLut(j, lut);
            view3D.updateLuts(volume);
          };
        })(i)
      );

    f.add(myState.channelGui[i], "level")
      .max(1.0)
      .min(0.0)
      .step(0.001)
      .onChange(
        (function (j) {
          return function (value) {
            const hwindow = myState.channelGui[j].window;
            const hlevel = value;
            const lut = new Lut().createFromWindowLevel(hwindow, hlevel);
            volume.setLut(j, lut);
            view3D.updateLuts(volume);
          };
        })(i)
      );
    f.add(myState.channelGui[i], "reset");
    f.add(myState.channelGui[i], "autoIJ");
    f.add(myState.channelGui[i], "auto0");
    f.add(myState.channelGui[i], "bestFit");
    f.add(myState.channelGui[i], "pct50_98");
    f.add(myState.channelGui[i], "colorize");
    f.add(myState.channelGui[i], "colorizeAlpha")
      .max(1.0)
      .min(0.0)
      .onChange(
        (function (j) {
          return function (value) {
            if (myState.channelGui[j].colorizeEnabled) {
              volume.setColorPaletteAlpha(j, value);
              view3D.updateLuts(volume);
            }
          };
        })(i)
      );
    f.add(myState.channelGui[i], "glossiness")
      .max(100.0)
      .min(0.0)
      .onChange(
        (function (j) {
          return function () {
            view3D.updateChannelMaterial(
              volume,
              j,
              myState.channelGui[j].colorD,
              myState.channelGui[j].colorS,
              myState.channelGui[j].colorE,
              myState.channelGui[j].glossiness
            );
            view3D.updateMaterial(volume);
          };
        })(i)
      );
  }

  for (let channelIndex = 0; channelIndex < myState.channelGui.length; channelIndex++) {
    view3D.updateChannelMaterial(
      volume,
      channelIndex,
      myState.channelGui[channelIndex].colorD,
      myState.channelGui[channelIndex].colorS,
      myState.channelGui[channelIndex].colorE,
      myState.channelGui[channelIndex].glossiness
    );
  }
  view3D.updateMaterial(volume);
}

function loadImageData(jsonData: ImageInfo, volumeData: Uint8Array[]) {
  const vol = new Volume(jsonData);
  myState.volume = vol;

  // tell the viewer about the image AFTER it's loaded
  //view3D.removeAllVolumes();
  //view3D.addVolume(vol);

  // get data into the image
  for (let i = 0; i < volumeData.length; ++i) {
    // where each volumeData element is a flat Uint8Array of xyz data
    // according to jsonData.tile_width*jsonData.tile_height*jsonData.tiles
    // (first row of first plane is the first data in
    // the layout, then second row of first plane, etc)
    vol.setChannelDataFromVolume(i, volumeData[i], DATARANGE_UINT8);

    setInitialRenderMode();

    view3D.removeAllVolumes();
    view3D.addVolume(vol);

    for (let ch = 0; ch < vol.imageInfo.numChannels; ++ch) {
      view3D.setVolumeChannelEnabled(vol, ch, myState.channelGui[ch].enabled);
    }

    const maskChannelIndex = jsonData.channelNames.indexOf("SEG_Memb");
    view3D.setVolumeChannelAsMask(vol, maskChannelIndex);
    view3D.updateActiveChannels(vol);
    view3D.updateLuts(vol);
    view3D.updateLights(myState.lights);
    view3D.updateDensity(vol, densitySliderToView3D(myState.density));
    view3D.updateExposure(myState.exposure);
  }
  showChannelUI(vol);

  return vol;
}

let displayedVolume: Volume | null = null;
let displayedHistograms: Histogram[] = [];
let displayedDimsKey = "";

function getDimsKey(volume: Volume): string {
  const { volumeSize, subregionSize, subregionOffset } = volume.imageInfo;
  return [...volumeSize.toArray(), ...subregionSize.toArray(), ...subregionOffset.toArray()].join(",");
}

function remapDisplayRangesToHistogram(previous: Histogram, next: Histogram) {
  const remapBin = (bin: number): number =>
    Math.min(next.getNumBins(), Math.max(0, next.findFractionalBinOfValue(previous.getValueFromBinIndex(bin))));
  const remapLut = (lut: number): number => histogramValueToLut(next, lutToHistogramValue(previous, lut));

  // keep histogram opacity points on the same data values across timesteps and omezarr levels
  for (const point of histogramSelection.points) {
    point.bin = remapBin(point.bin);
  }
  myState.colormapMin = remapLut(myState.colormapMin);
  myState.colormapMax = remapLut(myState.colormapMax);
}

function onChannelDataArrived(v: Volume, channelIndex: number) {
  if (displayedVolume !== v) {
    displayedVolume = v;
    displayedHistograms = [];
    displayedDimsKey = "";
  }

  const hist = v.getHistogram(channelIndex);
  const previousHist = displayedHistograms[channelIndex];
  displayedHistograms[channelIndex] = hist;
  const rangeChanged =
    !previousHist || previousHist.getDataMin() !== hist.getDataMin() || previousHist.getDataMax() !== hist.getDataMax();

  if (!previousHist) {
    const hmin = hist.findBinOfPercentile(AUTO_LUT_MIN_PERCENTILE);
    const hmax = hist.findBinOfPercentile(AUTO_LUT_MAX_PERCENTILE);
    // 2D views show the plain values; the transparency ramp is only for the 3D view
    const lut = view3D.isHistogramDisabled()
      ? new Lut().createNoTransparency()
      : new Lut().createFromMinMax(scaleHistogramBinToLut(v, channelIndex, hmin), scaleHistogramBinToLut(v, channelIndex, hmax));
    v.setLut(channelIndex, lut);

    if (channelIndex === 0) {
      histogramSelection.points = createLinearHistogramOpacityPoints(hmin, hmax);
    }
  } else if (rangeChanged && channelIndex === 0) {
    remapDisplayRangesToHistogram(previousHist, hist);
  }

  view3D.onVolumeData(v, [channelIndex]);
  view3D.setVolumeChannelEnabled(v, channelIndex, myState.channelGui[channelIndex].enabled);
  view3D.updateActiveChannels(v);

  // with an unchanged data range the lut and colormap palette are still valid for the new data
  if (rangeChanged) {
    if (previousHist && channelIndex === 0) {
      // the remapped colormap range is shared by every channel
      applyColormapToVolume(v);
      applyHistogramLutFromBins(0);
    } else {
      applyColormapToChannel(v, channelIndex);
      view3D.updateLuts(v);
    }
    updateChannelUI(v, channelIndex);
  } else {
    applyColormapToChannel(v, channelIndex);
    view3D.updateLuts(v);
  }

  if (v.isLoaded()) {
    setVolumeLoading(false);
    scaleSelectApi?.refreshLabel(v);
  }

  // the histogram canvas and its window belong to channel 0
  if (channelIndex === 0) {
    drawHistogramFromVolume(v, 0);
  }

  // timesteps keep the dimensions, so stepping through time skips this.
  const dimsKey = getDimsKey(v);
  if (dimsKey !== displayedDimsKey) {
    displayedDimsKey = dimsKey;
    remapSliceIndicesForRescaledVolume(v);
    syncCropInputsFromState();
    updateZSliceUI(v);
    updateSliceSelectorUI();
    applyCropRegionFromState();
  }

  if (channelIndex === 0) {
    restoreViewOnFirstData(v);
  }

  // `play` launch parameter: playback starts once the volume is loaded
  if (waitingToPlay && v.isLoaded()) {
    waitingToPlay = false;
    timeController.startPlayback();
  }

  view3D.redraw();
}

function onVolumeCreated(name: string, volume: Volume) {
  const myJson = volume.imageInfo;
  myState.volume = volume;
  myState.currentImageName = name;

  view3D.removeAllVolumes();
  view3D.addVolume(myState.volume);
  setInitialRenderMode();

  view3D.updateActiveChannels(myState.volume);
  applyColormapToVolume(myState.volume);
  view3D.updateLights(myState.lights);
  view3D.updateDensity(myState.volume, densitySliderToView3D(myState.density));
  view3D.updateExposure(myState.exposure);
  view3D.setBoundingBoxColor(myState.volume, myState.boundingBoxColor);
  view3D.setShowBoundingBox(myState.volume, myState.showBoundingBox);

  // apply a volume transform from an external source:
  if (myJson.transform) {
    const alignTransform = myJson.imageInfo.transform;
    view3D.setVolumeTranslation(myState.volume, myState.volume.voxelsToWorldSpace(alignTransform.translation));
    view3D.setVolumeRotation(myState.volume, alignTransform.rotation);
    view3D.setVolumeScale(myState.volume, alignTransform.scale);
  }

  // hardcoded a special volume to know it's segmentation channel for pick testing
  if (name === "testpick") {
    view3D.enablePicking(myState.volume, true, 0);
  } else {
    view3D.enablePicking(myState.volume, false);
  }

  timeController.resetForVolume();
  updateScenesUI();
  updateZSliceUI(myState.volume);
  resetSliceIndicesForVolume(myState.volume);
  cropSliceManager.resetCrop();
  restoreViewOnVolumeCreated(myState.volume);
  syncCropInputsFromState();
  applyCropRegionFromState();
  showChannelUI(myState.volume);
}

function setSyncMultichannelLoading(sync: boolean) {
  myState.loader.forEach((loader) => loader.syncMultichannelLoading(sync));
}

function goToZSlice(slice: number): boolean {
  if (view3D.setZSlice(myState.volume, slice)) {
    const zSlider = document.getElementById("zSlider") as HTMLInputElement;
    const zInput = document.getElementById("zValue") as HTMLInputElement;
    zInput.value = `${slice}`;
    zSlider.value = `${slice}`;
    return true;
  } else {
    return false;
  }

  // update UI if successful
}

const { loadTestData, loadVolume } = createLoaderOrchestration({
  state: myState,
  loaderContext,
  prefetchDistance: PREFETCH_DISTANCE,
  maxPrefetchChunks: MAX_PREFETCH_CHUNKS,
  onChannelDataArrived,
  onVolumeCreated,
  goToZSlice,
});

function drawHistogramFromVolume(v: Volume, channelIndex: number) {
  histogramController?.drawHistogramFromVolume(v, channelIndex);
}

function applyHistogramLutFromBins(channelIndex: number) {
  histogramController?.applyHistogramLutFromBins(channelIndex);
}

function scaleHistogramBinToLut(volume: Volume, channelIndex: number, bin: number): number {
  return histogramBinToLut(volume.getHistogram(channelIndex), bin);
}

function applyColormapToChannel(volume: Volume, channelIndex: number): void {
  colormapController?.applyColormapToChannel(volume, channelIndex);
}

function applyColormapToVolume(volume: Volume): void {
  colormapController?.applyColormapToVolume(volume);
}

function getStateColorizeFeature(): ColorizeFeature | null {
  return colormapController?.getStateColorizeFeature() ?? null;
}

function syncColorInputsToState() {
  const hexValue = rgb01ToHex(myState.backgroundColor);

  const backgroundColorInput = document.getElementById("backgroundColor-input") as HTMLInputElement | null;
  if (backgroundColorInput) {
    backgroundColorInput.value = hexValue;
  }

  const backgroundSwatch = document.getElementById("backgroundColor") as HTMLButtonElement | null;
  if (backgroundSwatch) {
    backgroundSwatch.style.background = hexValue;
  }

  document.body.style.background = hexValue;
}

const DEFAULT_STATE = createInitialState();
let setViewMode: ((mode: CameraMode) => void) | null = null;

const unlessDefault = <T>(value: T, defaultValue: T): T | undefined => (value === defaultValue ? undefined : value);

// links use full-resolution voxel indices
const rescaleIndex = (index: number, fromSize: number, toSize: number): number =>
  fromSize > 1 ? Math.round((index / (fromSize - 1)) * (toSize - 1)) : 0;

function captureViewParams(): ViewParams {
  const volume = myState.volume;
  const { volumeSize, originalSize } = volume.imageInfo;
  const mode = currentCameraMode;
  const slices = cropSliceManager.getSliceIndices();
  const sliceAxes: CropAxis[] = mode === "ORTHO" ? CROP_AXES : mode === "3D" ? [] : [mode.toLowerCase() as CropAxis];
  const crop = CROP_AXES.map((axis): Range => {
    const { min, max } = cropAxisStateKeys[axis];
    return [Math.floor(myState[min] * originalSize[axis]), Math.ceil(myState[max] * originalSize[axis])];
  });
  const isFullCrop = CROP_AXES.every((axis, i) => crop[i][0] === 0 && crop[i][1] === originalSize[axis]);
  const cam = view3D.getCameraState();
  const isDefaultCmRange =
    myState.colormapMin === DEFAULT_STATE.colormapMin && myState.colormapMax === DEFAULT_STATE.colormapMax;

  const view: ViewParams = {
    view: unlessDefault(mode, "3D"),
    slice: sliceAxes.length
      ? sliceAxes.map((axis) => rescaleIndex(slices[axis], volumeSize[axis], originalSize[axis]))
      : undefined,
    crop: isFullCrop ? undefined : crop,
    cam: [...cam.position, ...cam.target, ...cam.up, ...(cam.orthoScale !== undefined ? [cam.orthoScale] : [])],
    colormap: unlessDefault(myState.colormap, DEFAULT_STATE.colormap),
    invert: unlessDefault(myState.colormapInverted, DEFAULT_STATE.colormapInverted),
    cmrange: isDefaultCmRange ? undefined : [myState.colormapMin, myState.colormapMax],
    cmlock: unlessDefault(myState.colormapRangeMapped, DEFAULT_STATE.colormapRangeMapped),
    opacity: unlessDefault(Math.round(myState.density), DEFAULT_STATE.density),
    grid: unlessDefault(myState.showBoundingBox, DEFAULT_STATE.showBoundingBox),
    bg: unlessDefault(rgb01ToHex(myState.backgroundColor), rgb01ToHex(DEFAULT_STATE.backgroundColor)),
    time: unlessDefault(myState.currentFrame, 0),
  };

  // the histogram opacity points are only written when they differ from the automatic ramp
  if (volume.getChannel(0)?.loaded) {
    const hist = volume.getHistogram(0);
    const { points } = histogramSelection;
    const auto = createLinearHistogramOpacityPoints(
      hist.findBinOfPercentile(AUTO_LUT_MIN_PERCENTILE),
      hist.findBinOfPercentile(AUTO_LUT_MAX_PERCENTILE)
    );
    const isAuto =
      points.length === auto.length &&
      points.every((point, i) => point.bin === auto[i].bin && point.opacity === auto[i].opacity);
    if (!isAuto) {
      view.transparency = points.map((point): Range => [hist.getValueFromBinIndex(point.bin), point.opacity]);
    }
  }
  return view;
}

function applyStateFromView(view: ViewParams) {
  if (view.colormap && colorizercolormaps[view.colormap]) myState.colormap = view.colormap;
  if (view.invert !== undefined) myState.colormapInverted = view.invert;
  if (view.cmrange) [myState.colormapMin, myState.colormapMax] = view.cmrange;
  if (view.cmlock !== undefined) myState.colormapRangeMapped = view.cmlock;
  if (view.opacity !== undefined) myState.density = view.opacity;
  if (view.grid !== undefined) myState.showBoundingBox = view.grid;
  if (view.bg) myState.backgroundColor = hexToRgb01(view.bg, myState.backgroundColor);
}

const getShape = (volume: Volume): number[] => {
  const { x, y, z } = volume.imageInfo.originalSize;
  return [x, y, z];
};

// set while local data is opened for a link, the linked view is only applied when the shape matches
let expectedLocal: { local: string; shape: number[] } | null = null;

function restoreViewOnVolumeCreated(volume: Volume) {
  const expected = expectedLocal;
  expectedLocal = null;
  const shape = getShape(volume);
  if (expected && pendingView && expected.shape.some((size, i) => size !== shape[i])) {
    pendingView = null;
    setUiInfo(
      `${describeLocal(myState.currentImageName, shape)} does not match the data this link was made with:\n` +
        `${describeLocal(expected.local, expected.shape)}\n\nThe linked view was not applied.`
    );
  }

  const crop = pendingView?.crop;
  if (!crop) {
    return;
  }
  const size = volume.imageInfo.originalSize;
  CROP_AXES.forEach((axis, i) => {
    myState[cropAxisStateKeys[axis].min] = Math.min(1, crop[i][0] / size[axis]);
    myState[cropAxisStateKeys[axis].max] = Math.min(1, crop[i][1] / size[axis]);
  });
}

function restoreViewOnFirstData(volume: Volume) {
  const view = pendingView;
  pendingView = null;
  if (!view) {
    return;
  }

  if (view.view) {
    setViewMode?.(view.view);
  }

  if (view.time) {
    timeController.goToFrame(Math.min(view.time, timeController.getNumberOfTimesteps() - 1));
  }

  const slice = view.slice;
  if (slice) {
    const { volumeSize, originalSize } = volume.imageInfo;
    const mode = currentCameraMode;
    const isSingleSlice = mode === "X" || mode === "Y" || mode === "Z";
    const axes: CropAxis[] = slice.length === 3 ? CROP_AXES : isSingleSlice ? [mode.toLowerCase() as CropAxis] : [];
    const indices: Partial<Record<CropAxis, number>> = {};
    axes.forEach((axis, i) => {
      indices[axis] = rescaleIndex(slice[i], originalSize[axis], volumeSize[axis]);
    });
    cropSliceManager.setSliceIndices(indices);
  }

  if (view.transparency) {
    const hist = volume.getHistogram(0);
    const toBin = (value: number) => Math.max(0, Math.min(hist.getNumBins(), hist.findFractionalBinOfValue(value)));
    histogramSelection.points = view.transparency
      .map(([value, opacity]) => ({ bin: toBin(value), opacity }))
      .sort((a, b) => a.bin - b.bin);
    histogramController?.applyHistogramLutFromBins(0);
  }

  if (view.cam) {
    const c = view.cam;
    view3D.setCameraState({
      position: [c[0], c[1], c[2]],
      target: [c[3], c[4], c[5]],
      up: [c[6], c[7], c[8]],
      orthoScale: c[9],
    });
  }
}

function main() {
  const ui = getAppUiElements();
  applyStateFromView(urlParams.view);

  const el = ui.viewerPanel;
  if (!el) {
    return;
  }
  view3D = new View3d({ parentElement: el });
  view3D.setBackgroundColor(myState.backgroundColor);
  view3D.setScaleBarPosition(20, 24, ViewportCorner.BOTTOM_RIGHT);
  syncColorInputsToState();

  view3D.setCropHandlesChangeHandler((region, committed) => {
    myState.cropXmin = region.xmin;
    myState.cropXmax = region.xmax;
    myState.cropYmin = region.ymin;
    myState.cropYmax = region.ymax;
    myState.cropZmin = region.zmin;
    myState.cropZmax = region.zmax;
    syncCropInputsFromState();

    if (committed) {
      applyCropRegionFromState();
    } else {
      view3D.updateVisibleRegion(
        myState.volume,
        region.xmin,
        region.xmax,
        region.ymin,
        region.ymax,
        region.zmin,
        region.zmax,
        false
      );
    }
  });

  const cropHandlesToggle = document.getElementById("cropHandlesToggle") as HTMLButtonElement | null;
  if (cropHandlesToggle) {
    cropHandlesToggle.setAttribute("aria-checked", String(cropHandlesToggleOn));
    cropHandlesToggle.addEventListener("click", () => {
      cropHandlesToggleOn = !cropHandlesToggleOn;
      cropHandlesToggle.setAttribute("aria-checked", String(cropHandlesToggleOn));
      updateCropHandlesEnabled();
    });
  }

  if (urlParams.launch.turntable) {
    const appLayout = document.querySelector(".app");
    view3D.setAutoRotate(true);
    appLayout?.addEventListener("mouseenter", () => {
      view3D.setAutoRotate(false);
    });
    appLayout?.addEventListener("mouseleave", () => {
      view3D.setAutoRotate(true);
    });
  }

  if (urlParams.launch.play) {
    const appLayout = document.querySelector(".app");
    appLayout?.addEventListener("mouseenter", () => {
      timeController.stopPlayback();
    });
    appLayout?.addEventListener("mouseleave", () => {
      if (!waitingToPlay) {
        timeController.startPlayback();
      }
    });
  }

  const setScaleError = (warning?: string) => setUiNote(warning);

  // levels that don't fit are disabled in the dropdown, so any level picked here can be loaded
  const applyScaleLevel = async (level?: number): Promise<void> => {
    updateAddressBar({ scale: level });
    await myState.volume.updateRequiredData({ useExplicitLevel: level !== undefined, multiscaleLevel: level });
  };

  if (ui.omeZarrScaleSelect && ui.omeZarrScaleOptions) {
    scaleSelectApi = setupScaleSelect({
      button: ui.omeZarrScaleSelect,
      optionsList: ui.omeZarrScaleOptions,
      getVolume: () => myState.volume,
      applyScaleLevel,
      onShowError: setScaleError,
    });
  }

  view3D.setLoadErrorHandler((_volume, error) => {
    setVolumeLoading(false);
    scaleSelectApi?.stopLoading();
    if (error instanceof Error && error.message === SCALE_TOO_LARGE_MESSAGE) {
      setScaleError(SCALE_TOO_LARGE_MESSAGE);
      scaleSelectApi?.setSelection("auto");
      updateAddressBar({ scale: undefined });
    }
  });

  const sourceUrlInput = ui.sourceUrlInput;
  const sourceForm = ui.sourceForm;
  const loadSourceBtn = ui.sourceLoadButton;
  const defaultSource = TEST_DATA.defaultOmeZarr.url as string;

  const setSourceError = (warning?: string) => setUiNote(warning);

  const clearView = () => {
    view3D.removeAllVolumes();
    view3D.redraw();
  };

  const loadSource = async (source: string, scale?: ScaleParam) => {
    if (sourceUrlInput) {
      sourceUrlInput.value = source;
    }

    if (!source) {
      setSourceError("Please provide a source URL.");
      clearView();
      return;
    }

    const type = await inferVolumeFileFormat(source);
    if (!type) {
      setSourceError(
        "Unsupported source. Supported: OME-Zarr (.zarr, .ome.zarr, or a URL with Zarr metadata), " +
          "TIFF/OME-TIFF (.tif, .tiff, .ome.tif, .ome.tiff), HDF5 (.h5, .hdf5)"
      );
      clearView();
      return;
    }

    try {
      setScaleError();
      setSourceError();
      setVolumeLoading(true);
      await loadTestData("url", { type, url: source }, scale);
      updateAddressBar({
        src: source,
        scale: myState.volume.loadSpecRequired.useExplicitLevel ? scale : undefined,
        local: undefined,
        shape: undefined,
      });
    } catch (error) {
      console.error(error);
      setSourceError(getSourceLoadErrorMessage(error));
      clearView();
      setVolumeLoading(false);
    }
  };

  const loadLocal = async (name: string, spec: TestDataSpec) => {
    const linked = readUrlParams().data;
    const skippedView = pendingView && linked.local && name !== linked.local ? linked.local : null;
    if (!linked.local || skippedView) {
      pendingView = null;
    }
    expectedLocal = pendingView && linked.local && linked.shape ? { local: linked.local, shape: linked.shape } : null;

    if (sourceUrlInput) {
      sourceUrlInput.value = "";
    }
    try {
      setScaleError();
      setSourceError();
      setUiInfo();
      setVolumeLoading(true);
      await loadTestData(name, spec);
      updateAddressBar({ src: undefined, scale: undefined, local: name, shape: getShape(myState.volume) });
      if (skippedView) {
        setUiInfo(
          `${name} is not the file this link was made with:\n${describeLocal(skippedView, linked.shape)}` +
            "\n\nThe linked view was not applied."
        );
      }
    } catch (error) {
      console.error(error);
      setSourceError(`Could not load "${name}"`);
      clearView();
      setVolumeLoading(false);
    }
  };

  const loadLocalFile = (file: File) => {
    const type = pathToFileType(file.name);
    if (type !== VolumeFileFormat.TIFF && type !== VolumeFileFormat.H5) {
      setSourceError("Unsupported file type. Supported local files: .tif, .tiff, .ome.tif, .ome.tiff, .h5, .hdf5");
      return;
    }
    void loadLocal(file.name, { type, url: "", file });
  };

  const loadLocalZarr = (fileList: FileList) => {
    const name = fileList[0].webkitRelativePath.split("/")[0];
    const files = new Map<string, File>();
    for (const file of Array.from(fileList)) {
      files.set(file.webkitRelativePath.slice(name.length + 1), file);
    }
    void loadLocal(name, { type: VolumeFileFormat.ZARR, url: name, files });
  };

  const sourceFileInput = ui.sourceFileInput;
  sourceFileInput?.addEventListener("change", () => {
    const file = sourceFileInput.files?.[0];
    sourceFileInput.value = "";
    if (file) {
      void loadLocalFile(file);
    }
  });

  const sourceFolderInput = ui.sourceFolderInput;
  sourceFolderInput?.addEventListener("change", () => {
    const fileList = sourceFolderInput.files;
    if (fileList?.length) {
      loadLocalZarr(fileList);
    }
    sourceFolderInput.value = "";
  });

  let selectOnMouseUp = false;
  sourceUrlInput?.addEventListener("focus", () => {
    sourceUrlInput.select();
    selectOnMouseUp = true;
  });
  sourceUrlInput?.addEventListener("mouseup", (event) => {
    if (selectOnMouseUp) {
      event.preventDefault();
      selectOnMouseUp = false;
    }
  });

  sourceUrlInput?.addEventListener("input", () => {
    setSourceError();
  });

  const urlDialog = ui.urlDialog;
  const closeUrlDialog = () => {
    if (urlDialog) {
      urlDialog.hidden = true;
    }
  };
  const openUrlDialog = () => {
    if (urlDialog) {
      urlDialog.hidden = false;
      sourceUrlInput?.focus();
    }
  };
  ui.urlDialogClose?.addEventListener("click", closeUrlDialog);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && urlDialog && !urlDialog.hidden) {
      closeUrlDialog();
    }
  });

  if (ui.importButton && ui.importMenu && ui.menuScrim) {
    setupImportMenu({
      button: ui.importButton,
      menu: ui.importMenu,
      scrim: ui.menuScrim,
      onLoadUrl: openUrlDialog,
      onImportFile: () => sourceFileInput?.click(),
      onImportOmeZarr: () => sourceFolderInput?.click(),
    });
  }

  const triggerSourceLoad = async () => {
    const source = sourceUrlInput?.value.trim() ?? "";
    if (!source) return;
    closeUrlDialog();
    const current = readUrlParams().data;
    pendingView = null;
    setUiInfo();
    await loadSource(source, source === current.src ? current.scale : undefined);
  };

  sourceForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await triggerSourceLoad();
  });

  if (!sourceForm) {
    loadSourceBtn?.addEventListener("click", async () => {
      await triggerSourceLoad();
    });
  }

  // Small readout in the bottom-right of the viewer showing the voxel coordinates and intensity
  // value under the cursor, while hovering a 2D slice view (X, Y, or Z).
  const pixelInfoBox = document.createElement("div");
  Object.assign(pixelInfoBox.style, {
    fontFamily: '"Geist Mono", monospace',
    position: "absolute",
    left: "50%",
    transform: "translateX(-50%)",
    bottom: "20px",
    width: "240px",
    boxSizing: "border-box",
    padding: "6px 8px",
    background: "rgba(255, 255, 255, 0.95)",
    color: "#1b1c1b",
    border: "1px solid #d9d9d3",
    fontSize: "12px",
    lineHeight: "1.4",
    borderRadius: "6px",
    boxShadow: "0 8px 30px rgba(20, 24, 22, 0.10), 0 1px 2px rgba(20, 24, 22, 0.08)",
    pointerEvents: "none",
    whiteSpace: "pre",
    textAlign: "center",
    display: "none",
    zIndex: "10",
  } as Partial<CSSStyleDeclaration>);
  view3D.getDOMElement().appendChild(pixelInfoBox);

  const getHoverChannel = (): number => {
    const enabled = myState.channelGui?.findIndex((ch) => ch.enabled);
    return enabled !== undefined && enabled >= 0 ? enabled : 0;
  };

  el.addEventListener("mousemove", (e: Event) => {
    const event = e as MouseEvent;
    const intersectedObject = view3D.hitTest(event.offsetX, event.offsetY);
    if (intersectedObject !== -1) {
      el.style.cursor = "pointer";
      console.log("picked " + intersectedObject);
      view3D.setSelectedID(myState.volume, myState.colorizeChannel, intersectedObject);
    } else {
      el.style.cursor = "default";
      view3D.setSelectedID(myState.volume, myState.colorizeChannel, -1);
    }

    const channel = getHoverChannel();
    const pixelInfo = view3D.getSlicePixelInfo(event.offsetX, event.offsetY, channel);
    if (pixelInfo) {
      const value = Number.isFinite(pixelInfo.value)
        ? Number.isInteger(pixelInfo.value)
          ? pixelInfo.value
          : pixelInfo.value.toFixed(3)
        : "-";
      const channelName = myState.volume?.channelNames?.[channel] ?? `Channel ${channel}`;
      pixelInfoBox.textContent =
        `x: ${pixelInfo.x}  y: ${pixelInfo.y}  z: ${pixelInfo.z}\n` + `Intensity: ${value}`;
      pixelInfoBox.style.display = "";
    } else {
      pixelInfoBox.style.display = "none";
    }
  });

  el.addEventListener("mouseleave", () => {
    pixelInfoBox.style.display = "none";
  });

  bindPrimaryViewControls({
    state: myState,
    view3D,
  });

  setupRangeFillSync();

  syncVersionBadge();

  // error/info modals: dismiss via their X button or Escape
  document.getElementById("error-note-close")?.addEventListener("click", () => setUiNote());
  document.getElementById("info-note-close")?.addEventListener("click", () => setUiInfo());
  setupCopyButton();
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setUiNote();
      setUiInfo();
    }
  });

  const changeRenderMode = (pt: boolean, mp: boolean) => {
    myState.isPT = pt;
    myState.isMP = mp;
    view3D.setVolumeRenderMode(pt ? RENDERMODE_PATHTRACE : RENDERMODE_RAYMARCH);
    view3D.setMaxProjectMode(myState.volume, mp);
  };

  bindRenderControls({
    state: myState,
    view3D,
    onSceneChange: (nextScene: number) => {
      if (myState.loader.length > 1 && myState.scene !== nextScene) {
        myState.scene = nextScene;
        setVolumeLoading(true);
        void loadVolume(myState.currentImageName, new LoadSpec(), myState.loader[myState.scene]);
      }
    },
    goToZSlice,
    changeRenderMode,
    gammaSliderToImageValues,
  });

  histogramController = createHistogramController({
    canvas: ui.histogramCanvas,
    pointTag: ui.histogramPointTag,
    selection: histogramSelection,
    getVolume: () => myState.volume,
    getView3D: () => view3D,
    getColormapStops: () => colormapController?.getColormapStops() ?? null,
    getColormapRange: () => {
      const range = colormapController?.getChannelColormapRange(myState.volume, 0);
      return { min: range?.minBin ?? myState.colormapMin, max: range?.maxBin ?? myState.colormapMax };
    },
    onLutUpdated: (volume, channelIndex) => {
      applyColormapToChannel(volume, channelIndex);
    },
  });
  histogramController.setupInteractions();

  if (ui.viewSegmented) {
    setViewMode = setupViewMode({
      segmented: ui.viewSegmented,
      view3D,
      onModeChange: (mode) => {
        setActiveSliceMode(mode);
        histogramController?.applyHistogramLutFromBins(0);
      },
    });
  }

  colormapController = createColormapController({
    state: myState,
    getVolume: () => myState.volume,
    getView3D: () => view3D,
    onColormapChange: () => {
      histogramController?.drawHistogramFromVolume(myState.volume, 0);
    },
  });
  colormapController.setupColorizeControls();
  colormapController.setupColormapRangeControls();
  colormapController.setupColormapChipControl();
  colormapController.setupColormapInvertControl();

  setupCropControls();
  setupSliceSelectorControls();
  timeController.setupTimeControls();
  setupGui(el);

  if (ui.panelLeft && ui.panelLeftHeader && ui.panelLeftCollapse
    && ui.panelRight && ui.panelRightHeader && ui.panelRightCollapse
    && ui.panelLowerRight && ui.panelLowerRightHeader && ui.panelLowerRightCollapse
  ) {
    setupPanelCollapse({
      left: {
        panel: ui.panelLeft,
        header: ui.panelLeftHeader,
        collapseButton: ui.panelLeftCollapse,
        openChevronPath: "M10 3 L5 8 l5 5",
        collapsedChevronPath: "M6 3 l5 5 -5 5",
        collapseLabel: "Collapse view and crop panel",
        expandLabel: "Expand view and crop panel",
      },
      right: {
        panel: ui.panelRight,
        header: ui.panelRightHeader,
        collapseButton: ui.panelRightCollapse,
        openChevronPath: "M6 3 l5 5 -5 5",
        collapsedChevronPath: "M10 3 L5 8 l5 5",
        collapseLabel: "Collapse appearance panel",
        expandLabel: "Expand appearance panel",
      },
      lowerRight: {
        panel: ui.panelLowerRight,
        header: ui.panelLowerRightHeader,
        collapseButton: ui.panelLowerRightCollapse,
        openChevronPath: "M6 3 l5 5 -5 5",
        collapsedChevronPath: "M10 3 L5 8 l5 5",
        collapseLabel: "Collapse path tracing panel",
        expandLabel: "Expand path tracing panel",
      }
    });
  }

  if (ui.exportButton && ui.exportMenu && ui.menuScrim) {
    setupExportMenu({
      button: ui.exportButton,
      menu: ui.exportMenu,
      scrim: ui.menuScrim,
      onView3D: () => view3D,
      onExportCroppedVolume: exportCroppedVolume,
      onCopyViewLink: () => {
        const data = readUrlParams().data;
        const view = pendingView ?? captureViewParams();
        const link = buildViewLink(data, view);
        // Copy immediately (the menu action is named for it); the copy button in
        // the info modal is the visible fallback with its own feedback.
        void copyText(link).catch(() => {
          /* copy failed: the copy button in the modal lets the user retry */
        });
        setUiInfo(
          "The URL was copied to the clipboard. It contains information about the dataset and appearance settings, so the same view can be shared.",
          { code: link }
        );
      },
    });
  }

  const invalidNote = urlParams.invalid.length
    ? `Some settings were ignored because their values are invalid: ${urlParams.invalid.join(", ")}.`
    : undefined;

  const linkedLocal = urlParams.data.src ? undefined : urlParams.data.local;
  if (linkedLocal) {
    const restores = pendingView ? describeView(pendingView) : [];
    setUiInfo(
      [
        `This link was made with local data:\n${describeLocal(linkedLocal, urlParams.data.shape)}`,
        restores.length ? `Open it to continue with this view:\n${toBullets(restores)}` : "Open it to continue.",
        invalidNote,
      ]
        .filter(Boolean)
        .join("\n\n"),
      {
        action: {
          label: `Open ${linkedLocal}…`,
          onClick: () =>
            [VolumeFileFormat.TIFF, VolumeFileFormat.H5].includes(pathToFileType(linkedLocal))
              ? sourceFileInput?.click()
              : sourceFolderInput?.click(),
        },
      }
    );
    return;
  }

  if (invalidNote) {
    setUiInfo(invalidNote);
  }

  void loadSource(urlParams.data.src ?? defaultSource, urlParams.data.scale);
}

document.body.onload = () => {
  main();
};