"""Benchmark XGBoost on single-date S2 vs. multi-season S2, Sentinel-1 SAR, and ADSDI GIS."""

from __future__ import annotations

import json
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.metrics import accuracy_score, f1_score, mean_absolute_error
from sklearn.model_selection import StratifiedGroupKFold
from xgboost import XGBClassifier, XGBRegressor

warnings.filterwarnings("ignore")

DATASET_DIR = Path(__file__).resolve().parent
CSV_PATH = DATASET_DIR / "al_dhafra_multisensor_salinity.csv"
OUT_JSON = DATASET_DIR / "multisensor_benchmark_results.json"

S2_WINTER = [
    "B02", "B03", "B04", "B05", "B06", "B07", "B08", "B8A", "B11", "B12",
    "NDVI", "SAVI", "NDWI", "NDSI", "NDSI_SWIR",
    "SI1", "SI2", "SI3", "SI4", "SI_SWIR", "SWIR_ratio", "BI", "CRSI",
]
S2_SUMMER = [
    "B04_sum", "B08_sum", "B11_sum", "B12_sum",
    "NDVI_sum", "NDSI_SWIR_sum", "BI_sum",
    "dNDVI", "dB04", "dB08", "dB11", "dB12", "dNDSI_SWIR",
]
S1_SAR = ["s1_vv_db", "s1_vh_db", "s1_vh_vv_db", "s1_rvi"]
ADSDI_HYDRO = ["gw_salinity_min", "gw_salinity_max", "agri_suit_rating"]
ADSDI_SOIL = ["soil_code500k"]


def eval_feature_set(
    df: pd.DataFrame,
    cols: list[str],
    splits: list,
    y: np.ndarray,
    y_ece: np.ndarray,
    farm_mask: np.ndarray,
    veg_mask: np.ndarray,
    desert_mask: np.ndarray,
) -> tuple[dict, pd.Series]:
    X = df[cols].to_numpy(dtype=np.float64)
    oof_pred = np.empty_like(y)
    oof_ece = np.empty_like(y_ece)

    for fold_idx, (tr, va) in enumerate(splits):
        clf = XGBClassifier(
            n_estimators=300,
            learning_rate=0.05,
            max_depth=5,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_lambda=2.0,
            eval_metric="mlogloss",
            n_jobs=1,
            random_state=42 + fold_idx,
        )
        clf.fit(X[tr], y[tr])
        oof_pred[va] = clf.predict(X[va])

        reg = XGBRegressor(
            n_estimators=300,
            learning_rate=0.05,
            max_depth=5,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_lambda=2.0,
            n_jobs=1,
            random_state=42 + fold_idx,
        )
        reg.fit(X[tr], np.log1p(y_ece[tr]))
        oof_ece[va] = np.clip(np.expm1(reg.predict(X[va])), 0.0, 60.0)

    def metrics(mask: np.ndarray) -> tuple[float, float]:
        return (
            round(float(accuracy_score(y[mask], oof_pred[mask])), 4),
            round(float(f1_score(y[mask], oof_pred[mask], average="macro", zero_division=0)), 4),
        )

    f_acc, f_f1 = metrics(farm_mask)
    v_acc, v_f1 = metrics(veg_mask)
    d_acc, d_f1 = metrics(desert_mask)
    a_acc, a_f1 = metrics(np.ones(len(y), dtype=bool))
    rho_all, _ = spearmanr(y_ece, oof_ece)
    rho_farm, _ = spearmanr(y_ece[farm_mask], oof_ece[farm_mask])

    full_clf = XGBClassifier(
        n_estimators=300, learning_rate=0.05, max_depth=5,
        subsample=0.8, colsample_bytree=0.8, reg_lambda=2.0,
        eval_metric="mlogloss", n_jobs=1, random_state=42,
    )
    full_clf.fit(X, y)
    imp = pd.Series(full_clf.feature_importances_, index=cols).sort_values(ascending=False)

    res = {
        "n_features": len(cols),
        "farm_acc": f_acc,
        "farm_f1": f_f1,
        "veg_acc": v_acc,
        "veg_f1": v_f1,
        "desert_acc": d_acc,
        "desert_f1": d_f1,
        "all_acc": a_acc,
        "all_f1": a_f1,
        "all_mae_dsm": round(float(mean_absolute_error(y_ece, oof_ece)), 2),
        "all_spearman": round(float(rho_all), 4),
        "farm_spearman": round(float(rho_farm), 4),
    }
    return res, imp


def main() -> None:
    df = pd.read_csv(CSV_PATH)
    y = df["tier3"].to_numpy()
    y_ece = df["ece_midpoint_dsm"].to_numpy(dtype=np.float64)
    groups = df["polygon_id"].to_numpy()

    cv = StratifiedGroupKFold(n_splits=5)
    splits = list(cv.split(df, y, groups))

    farm_mask = df["is_farmland"].to_numpy()
    veg_mask = (df["NDVI"] > 0.20).to_numpy()
    desert_mask = ~farm_mask

    feature_sets = {
        "F1_S2_Winter_Only": S2_WINTER,
        "F2_S2_Winter_Plus_Summer": S2_WINTER + S2_SUMMER,
        "F3_PureSat_S2Multi_Plus_S1SAR": S2_WINTER + S2_SUMMER + S1_SAR,
        "F4_PureSat_Plus_ADSDI_HydroAgri": S2_WINTER + S2_SUMMER + S1_SAR + ADSDI_HYDRO,
        "F5_All_Plus_Soil500K": S2_WINTER + S2_SUMMER + S1_SAR + ADSDI_HYDRO + ADSDI_SOIL,
    }

    rows = []
    imps = {}
    for name, cols in feature_sets.items():
        res, imp = eval_feature_set(df, cols, splits, y, y_ece, farm_mask, veg_mask, desert_mask)
        res["feature_set"] = name
        rows.append(res)
        imps[name] = imp.head(12).round(4).to_dict()

    res_df = pd.DataFrame(rows)[[
        "feature_set", "n_features",
        "farm_acc", "farm_f1", "veg_f1", "desert_acc", "desert_f1",
        "all_acc", "all_f1", "all_mae_dsm", "all_spearman", "farm_spearman",
    ]]
    print("=== Multi-Sensor & GIS XGBoost Benchmark (Polygon-Grouped 5-Fold CV) ===")
    print(res_df.to_string(index=False))

    print("\nTop-12 Features (F3 Pure Satellite S2+Summer+S1):")
    print(pd.Series(imps["F3_PureSat_S2Multi_Plus_S1SAR"]).to_string())

    print("\nTop-12 Features (F5 Pure Satellite + ADSDI GIS):")
    print(pd.Series(imps["F5_All_Plus_Soil500K"]).to_string())

    OUT_JSON.write_text(json.dumps({"results": rows, "top_importances": imps}, indent=2))
    print(f"\nSaved benchmark results to {OUT_JSON}")


if __name__ == "__main__":
    main()
