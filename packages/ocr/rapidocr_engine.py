import threading
from typing import List, Optional

import numpy as np
from PIL import Image

from packages.ocr.base import BaseOcrEngine, OcrBlock, OcrError


class RapidOcrEngine(BaseOcrEngine):
    """
    RapidOCR (ONNX Runtime) implementation for multi-page document text
    recognition. Lightweight alternative to PaddleOCR - ships with default
    detection/recognition models and requires no separate paddle install.
    Loads the underlying models once per process.
    """

    _instance: Optional["RapidOcrEngine"] = None
    _lock = threading.Lock()

    def __init__(self):
        self._engine = None
        self._version = "3.10.0"

    @classmethod
    def get_instance(cls) -> "RapidOcrEngine":
        """Singleton accessor ensuring models are loaded once per process."""
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = cls()
        return cls._instance

    @property
    def engine_name(self) -> str:
        return "RapidOCR"

    @property
    def engine_version(self) -> Optional[str]:
        return self._version

    def _get_engine(self):
        if self._engine is None:
            try:
                from rapidocr import RapidOCR

                self._version = getattr(__import__("rapidocr"), "__version__", self._version)
                self._engine = RapidOCR()
            except Exception as exc:
                raise OcrError(f"Failed to initialize RapidOCR engine: {exc}") from exc
        return self._engine

    def process_image(self, image: Image.Image) -> List[OcrBlock]:
        """Convert PIL Image to RGB numpy array and perform inference."""
        engine = self._get_engine()

        if image.mode not in ("RGB", "L"):
            rgb_img = image.convert("RGB")
        else:
            rgb_img = image

        np_img = np.array(rgb_img)

        try:
            raw_results = engine(np_img)
        except Exception as exc:
            raise OcrError(f"RapidOCR inference failed: {exc}") from exc

        blocks: List[OcrBlock] = []
        if raw_results is None:
            return blocks

        # RapidOCR output styles:
        #   v3.x: result object with .txts / .boxes / .scores
        #   legacy: (rows, elapse) where rows = [[box, text, score], ...]
        if hasattr(raw_results, "txts"):
            texts = list(raw_results.txts) if raw_results.txts is not None else []
            boxes = (
                np.asarray(raw_results.boxes).round(1).tolist()
                if raw_results.boxes is not None
                else []
            )
            scores = (
                [float(x) for x in raw_results.scores]
                if raw_results.scores is not None
                else [1.0] * len(texts)
            )
        else:
            rows = raw_results[0] or []
            texts = [str(r[1]) for r in rows]
            boxes = [np.asarray(r[0]).round(1).tolist() for r in rows]
            scores = [float(r[2]) for r in rows]

        for text, box, score in zip(texts, boxes, scores):
            clean = str(text).strip()
            if not clean:
                continue
            bbox: Optional[List[List[float]]] = None
            if box is not None:
                try:
                    if len(box) == 4 and not isinstance(box[0], (list, tuple)):
                        x0, y0, x1, y1 = box
                        bbox = [[float(x0), float(y0)], [float(x1), float(y0)], [float(x1), float(y1)], [float(x0), float(y1)]]
                    else:
                        bbox = [[float(pt[0]), float(pt[1])] for pt in box]
                except Exception:
                    bbox = None
            blocks.append(OcrBlock(text=clean, confidence=float(score), bbox=bbox))

        return _reading_order(blocks)


def _bbox_metrics(block: OcrBlock):
    if not block.bbox:
        return None
    xs = [point[0] for point in block.bbox]
    ys = [point[1] for point in block.bbox]
    return (sum(ys) / len(ys), min(xs), max(ys) - min(ys))


def _reading_order(blocks: List[OcrBlock]) -> List[OcrBlock]:
    """Sort blocks top-to-bottom, then left-to-right within each text row."""
    positioned = [(block, _bbox_metrics(block)) for block in blocks]
    if not any(metrics for _, metrics in positioned):
        return blocks

    ordered = sorted(
        positioned,
        key=lambda pair: (
            pair[1][0] if pair[1] else float("inf"),
            pair[1][1] if pair[1] else float("inf"),
        ),
    )

    rows: List[List[OcrBlock]] = []
    row_centers: List[float] = []
    row_heights: List[float] = []
    for block, metrics in ordered:
        if metrics is None:
            rows.append([block])
            row_centers.append(float("inf"))
            row_heights.append(0.0)
            continue
        center, _, height = metrics
        if rows and abs(center - row_centers[-1]) <= max(8.0, row_heights[-1] * 0.6):
            rows[-1].append(block)
            count = len(rows[-1])
            row_centers[-1] = (row_centers[-1] * (count - 1) + center) / count
            row_heights[-1] = max(row_heights[-1], height)
        else:
            rows.append([block])
            row_centers.append(center)
            row_heights.append(height)

    result: List[OcrBlock] = []
    for row in rows:
        result.extend(sorted(
            row,
            key=lambda block: _bbox_metrics(block)[1] if _bbox_metrics(block) else 0.0,
        ))
    return result
