# QIM Volume Explorer

The QIM Volume Explorer is a browser-based data exploration tool for 3D image analysis, developed by the [QIM Center](https://qim.dk/).

It is implemented on top of the [vole-core library](https://github.com/allen-cell-animated/vole-core), made by the [Allen Institute for Cell Science](https://www.allencell.org/).

![QIM Volume Explorer demo](docs/gifs/VolumeExplorer2.gif)

## Features

- **Volumetric 3D rendering** — interactive volume rendering with adjustable opacity.
- **2D slice and ortho views** — jump between X, Y, and Z slice views, three-way orthogonal views, and the 3D volume with a single control, and step through slices with a slider.
- **Multiple data formats** — load OME-Zarr, TIFF/OME-TIFF, and HDF5 data directly from a URL (see [Supported data types](#supported-data-types)).
- **Colormaps & histogram** — pick from a set of scientific colormaps (viridis, plasma, inferno, magma, cividis, grayscale), invert them, and drive the intensity window by brushing directly on the intensity histogram.
- **Area of interest cropping** — crop X/Y/Z with dual sliders or numeric indices, and toggle draggable 3D crop handles right in the viewport. Copy the crop coordinates for reuse elsewhere.
- **OME-Zarr scale level selection** — automatically pick the most detailed level that fits in memory, or override it per dataset from the top bar.
- **Pixel readout** — hover over a 2D slice view to see the voxel coordinates and intensity value under the cursor.


## Installation

Install globally to get the `volume-explorer` command on your `PATH`:

```sh
npm install -g @qim3d/volume-explorer
volume-explorer
```

You can also run it without a global install:

```sh
npx @qim3d/volume-explorer
```

To open a dataset directly:

```sh
volume-explorer https://public.qim.dk/escargot/escargot.zarr/
```

## Usage

The explorer opens with a OME-Zarr public dataset by default. Paste any dataset URL into the top bar and press **Load** to switch.

### Supported data types

Data is loaded over HTTP(S), so the server must allow CORS requests from the explorer.

| Format | Extensions | Notes |
| --- | --- | --- |
| OME-Zarr | `.zarr`, `.ome.zarr` | Zarr v2/v3, OME-NGFF v0.1–v0.5, any subset of `t`, `c`, `z`, `y`, `x` axes, multiple scale levels. Plain Zarr without OME `multiscales` is not supported. |
| TIFF / OME-TIFF | `.tif`, `.tiff`, `.ome.tif`, `.ome.tiff` | Full resolution only (no pyramids). |
| HDF5 | `.h5`, `.hdf5` | 3-D (ZYX) or 4-D (CZYX) only; no time series. |


### URL parameters

| Parameter | Value |
| --- | --- |
|`src` | Dataset source URL |
| `scale` | Ome-ZARR Multiscale level |
| `local`, `shape` | Name and full-resolution `x,y,z` shape of local data. Local data can't be loaded from a link, so the app asks the user to open it and applies the view if both match |
| `view` | `3d`, `x`, `y`, `z` or `ortho` |
| `slice` | Slice index, or `x,y,z` in the `ortho` view |
| `crop` | `x0:x1,y0:y1,z0:z1` |
| `cam` | Camera position |
| `colormap` | Colormap name |
| `invert` | `1` inverts the colormap |
| `cmrange` | Colormap range `min:max`, 0–255 |
| `cmlock` | `1` locks the colormap range to the transparency range |
| `transparency` | Histogram opacity points `intensity:opacity,…` (opacity 0–1), e.g. `120:0,800:0.4,3400:1`. |
| `opacity` | 0–100 |
| `grid` | `1` shows the grid |
| `bg` | Background color as hex, e.g. `000000` |
| `time` | Time step (frame index) of a time series |
| `hidden` | `true` hides the UI |
| `turntable` | `true` rotates the camera |
| `play` | `true` plays the time series |
| `maxActiveRequests` | Number of concurrent data fetches |


### Advanced

There is a hidden menu for advanced users, accessible by pressing `Ctrl + Alt + 1` and `Ctrl + Alt + 2`. It exposes low-level rendering controls such as ray step size, camera focus/aperture, mask alpha, and per-channel isosurface values.

## Development

```sh
git clone git@github.com:qim-center/volume-explorer.git
cd volume-explorer
npm install
npm run dev
```

For a production-style local run that uses the packaged CLI and built assets:

```sh
npm run build
npm start
```

- The library code lives in `src/` and compiles to `es/`; the web app lives in `public/` and is built to `dist/app/`.
- `npm run checks` runs lint, typecheck, and tests.
