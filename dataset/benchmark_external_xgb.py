"""Benchmark XGBoost adding Copernicus DEM, Landsat LST, and ISRIC SoilGrids to F3 & F5."""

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
CSV_PATH = DATASET_DIR / "al_dhafra_multisensor_plus_external.csv"
OUT_JSON = DATASET_DIR / "external_benchmark_results.json"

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
DEM_FEATS = ["dem_elev_m", "dem_tpi_300m", "dem_relief_300m"]
LST_FEATS = ["lst_win_c", "lst_sum_c", "lst_delta_c"]
SOILGRIDS_FEATS = [
    "sg_sand_0_5", "sg_clay_0_5", "sg_silt_0_5",
    "sg_ph_0_5", "sg_cec_0_5", "sg_soc_0_5",
]
ADSDI_ALL = ["gw_salinity_min", "gw_salinity_max", "agri_suit_rating", "soil_code500k"]

F3 = S2_WINTER + S2_SUMMER + S1_SAR


def evaluate(
    df: pd.DataFrame,
    cols: list[str],
    splits: list,
    y: np.ndarray,
    y_ece: np.ndarray,
    farm_mask: np.ndarray,
    veg_mask: np.ndarray,
    desert_mask: np.ndarray,
    xgb_params: dict | None = None,
) -> tuple[dict, pd.Series]:
    params = dict(
        n_estimators=300,
        learning_rate=0.05,
        max_depth=5,
        subsample=0.8,
        colsample_bytree=0.8,
        reg_lambda=2.0,
    )
    if xgb_params:
        params.update(xgb_params)

    X = df[cols].to_numpy(dtype=np.float64)
    oof_pred = np.empty_like(y)
    oof_ece = np.empty_like(y_ece)

    for fold_idx, (tr, va) in enumerate(splits):
        clf = XGBClassifier(**params, eval_metric="mlogloss", n_jobs=1, random_state=42 + fold_idx)
        clf.fit(X[tr], y[tr])
        oof_pred[va] = clf.predict(X[va])

        reg = XGBRegressor(**params, n_jobs=1, random_state=42 + fold_idx)
        reg.fit(X[tr], np.log1p(y_ece[tr]))
        oof_ece[va] = np.clip(np.expm1(reg.predict(X[va])), 0.0, 60.0)

    def m(mask: np.ndarray) -> tuple[float, float]:
        return (
            round(float(accuracy_score(y[mask], oof_pred[mask])), 4),
            round(float(f1_score(y[mask], oof_pred[mask], average="macro", zero_division=0)), 4),
        )

    f_acc, f_f1 = m(farm_mask)
    v_acc, v_f1 = m(veg_mask)
    d_acc, d_f1 = m(desert_mask)
    a_acc, a_f1 = m(np.ones(len(y), dtype=bool))
    rho_all, _ = spearmanr(y_ece, oof_ece)
    rho_farm, _ = spearmanr(y_ece[farm_mask], oof_ece[farm_mask])

    full = XGBClassifier(**params, eval_metric="mlogloss", n_jobs=1, random_state=42)
    full.fit(X, y)
    imp = pd.Series(full.feature_importances_, index=cols).sort_values(ascending=False)

    return {
        "n_features": len(cols),
        "farm_acc": f_acc,
        "farm_f1": f_f1,
        "veg_f1": v_f1,
        "desert_acc": d_acc,
        "desert_f1": d_f1,
        "all_acc": a_acc,
        "all_f1": a_f1,
        "all_mae_dsm": round(float(mean_absolute_error(y_ece, oof_ece)), 2),
        "all_spearman": round(float(rho_all), 4),
        "farm_spearman": round(float(rho_farm), 4),
    }, imp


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

    experiments = [
        ("F3_S2_S1_Only", F3, None),
        ("F3a_Plus_CopernicusDEM", F3 + DEM_FEATS, None),
        ("F3b_Plus_DEM_LandsatLST", F3 + DEM_FEATS + LST_FEATS, None),
        ("F3c_OpenGlobal_All (DEM+LST+SoilGrids)", F3 + DEM_FEATS + LST_FEATS + SOILGRIDS_FEATS, None),
        ("F5_PrevBest (F3+ADSDI)", F3 + ADSDI_ALL, None),
        ("F6_F5_Plus_DEM_LST_SoilGrids", F3 + ADSDI_ALL + DEM_FEATS + LST_FEATS + SOILGRIDS_FEATS, None),
        (
            "F6_Tuned_Regularized",
            F3 + ADSDI_ALL + DEM_FEATS + LST_FEATS + SOILGRIDS_FEATS,
            {"n_estimators": 500, "learning_rate": 0.03, "max_depth": 4, "min_child_weight": 5, "subsample": 0.75, "colsample_bytree": 0.65, "reg_alpha": 0.5, "reg_lambda": 5.0},
        ),
        (
            "F3c_Tuned_Regularized",
            F3 + DEM_FEATS + LST_FEATS + SOILGRIDS_FEATS,
            {"n_estimators": 500, "learning_rate": 0.03, "max_depth": 4, "min_child_weight": 5, "subsample": 0.75, "colsample_bytree": 0.65, "reg_alpha": 0.5, "reg_lambda": 5.0},
        ),
    ]

    rows = []
    imps = {}
    for name, cols, params in experiments:
        res, imp = evaluate(df, cols, splits, y, y_ece, farm_mask, veg_mask, desert_mask, params)
        res["experiment"] = name
        rows.append(res)
        imps[name] = imp.head(15).round(4).to_dict()

    res_df = pd.DataFrame(rows)[[
        "experiment", "n_features",
        "farm_acc", "farm_f1", "veg_f1", "desert_acc", "desert_f1",
        "all_acc", "all_f1", "all_mae_dsm", "all_spearman", "farm_spearman",
    ]]
    print("=== External Data Sources Benchmark (Polygon-Grouped 5-Fold CV) ===")
    print(res_df.to_string(index=False))

    print("\nTop-15 Features (F3c Open Global: S2+S1+DEM+LST+SoilGrids):")
    print(pd.Series(imps["F3c_OpenGlobal_All (DEM+LST+SoilGrids)"]).to_string())

    print("\nTop-15 Features (F6 All Combined):")
    print(pd.Series(imps["F6_F5_Plus_DEM_LST_SoilGrids"]).to_string())

    OUT_JSON.write_text(json.dumps({"results": rows, "top_importances": imps}, indent=2))
    print(f"\nSaved results to {OUT_JSON}")


if __name__ == "__main__":
    main()
