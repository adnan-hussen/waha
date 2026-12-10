"""Leak-free evaluation of cleaned non-Misc Al Dhafra dataset (excluding urban Misc polygons)."""

from __future__ import annotations

import json
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.metrics import accuracy_score, classification_report, f1_score, mean_absolute_error
from sklearn.model_selection import StratifiedGroupKFold
from xgboost import XGBClassifier, XGBRegressor
from lightgbm import LGBMClassifier

warnings.filterwarnings("ignore")

DATASET_DIR = Path(__file__).resolve().parent
IN_CSV = DATASET_DIR / "al_dhafra_full_features.csv"
CLEAN_CSV = DATASET_DIR / "al_dhafra_clean_farmland_dataset.csv"
OUT_JSON = DATASET_DIR / "clean_farmland_results.json"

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
DEM_FEATS = ["dem_elev_m", "dem_tpi_300m", "dem_relief_300m", "dem_tpi_1500m", "dem_above_min_1500m", "dem_tpi_4000m"]
LST_FEATS = ["lst_win_c", "lst_sum_c", "lst_delta_c"]
SOILGRIDS = ["sg_sand_0_5", "sg_clay_0_5", "sg_silt_0_5", "sg_ph_0_5", "sg_cec_0_5", "sg_soc_0_5"]
PALSAR = ["palsar_hh_db", "palsar_hv_db", "palsar_hv_hh_db"]
MODIS = ["modis_lst_day_c", "modis_lst_night_c", "modis_diurnal_c"]
ADSDI = ["gw_salinity_min", "gw_salinity_max", "agri_suit_rating", "soil_code500k"]

OPEN_GLOBAL_COLS = S2_WINTER + S2_SUMMER + S1_SAR + DEM_FEATS + LST_FEATS + SOILGRIDS + PALSAR + MODIS
ALL_COLS = OPEN_GLOBAL_COLS + ADSDI


def eval_leakfree(
    df: pd.DataFrame,
    cols: list[str],
    name: str,
    top_k_inside_fold: int | None = None,
    use_blend: bool = False,
    xgb_kw: dict | None = None,
) -> dict:
    y = df["tier3"].to_numpy()
    y_ece = df["ece_midpoint_dsm"].to_numpy(float)
    groups = df["polygon_id"].to_numpy()
    fm = df["is_farmland"].to_numpy()
    vm = (df["NDVI"] > 0.20).to_numpy()

    X_full = df[cols].to_numpy(float)
    splits = list(StratifiedGroupKFold(n_splits=5).split(df, y, groups))

    params = dict(
        n_estimators=450,
        learning_rate=0.035,
        max_depth=5,
        min_child_weight=3,
        subsample=0.8,
        colsample_bytree=0.7,
        reg_alpha=0.2,
        reg_lambda=3.0,
    )
    if xgb_kw:
        params.update(xgb_kw)

    oof_prob = np.zeros((len(df), 3))
    oof_ece = np.empty_like(y_ece)

    for i, (tr, va) in enumerate(splits):
        X_tr, X_va = X_full[tr], X_full[va]
        if top_k_inside_fold is not None:
            sel_m = XGBClassifier(
                n_estimators=200, learning_rate=0.05, max_depth=4,
                subsample=0.8, colsample_bytree=0.8, eval_metric="mlogloss",
                n_jobs=1, random_state=42 + i,
            )
            sel_m.fit(X_tr, y[tr])
            top_idx = np.argsort(sel_m.feature_importances_)[::-1][:top_k_inside_fold]
            X_tr = X_tr[:, top_idx]
            X_va = X_va[:, top_idx]

        clf = XGBClassifier(**params, eval_metric="mlogloss", n_jobs=1, random_state=42 + i)
        clf.fit(X_tr, y[tr])
        prob = clf.predict_proba(X_va)

        if use_blend:
            lgb = LGBMClassifier(
                n_estimators=450, learning_rate=0.035, num_leaves=23,
                min_child_samples=15, subsample=0.8, colsample_bytree=0.7,
                reg_alpha=0.2, reg_lambda=3.0, verbose=-1, n_jobs=1, random_state=42 + i,
            )
            lgb.fit(X_tr, y[tr])
            prob = 0.5 * prob + 0.5 * lgb.predict_proba(X_va)

        oof_prob[va] = prob

        reg = XGBRegressor(**params, n_jobs=1, random_state=42 + i)
        reg.fit(X_tr, np.log1p(y_ece[tr]))
        oof_ece[va] = np.clip(np.expm1(reg.predict(X_va)), 0.0, 60.0)

    pred = oof_prob.argmax(axis=1)
    fsub = df[fm].copy()
    fsub["ok"] = (pred[fm] == y[fm]).astype(float)
    poly_avg_acc = float(fsub.groupby("polygon_id")["ok"].mean().mean())
    rho_all, _ = spearmanr(y_ece, oof_ece)
    rho_farm, _ = spearmanr(y_ece[fm], oof_ece[fm])

    res = {
        "experiment": name,
        "n_farm_rows": int(fm.sum()),
        "n_farm_polys": int(df.loc[fm, "polygon_id"].nunique()),
        "farm_acc": round(float(accuracy_score(y[fm], pred[fm])), 4),
        "farm_f1": round(float(f1_score(y[fm], pred[fm], average="macro")), 4),
        "poly_avg_farm_acc": round(poly_avg_acc, 4),
        "veg_f1": round(float(f1_score(y[vm], pred[vm], average="macro")), 4),
        "all_acc": round(float(accuracy_score(y, pred)), 4),
        "all_f1": round(float(f1_score(y, pred, average="macro")), 4),
        "farm_mae_dsm": round(float(mean_absolute_error(y_ece[fm], oof_ece[fm])), 2),
        "farm_spearman": round(float(rho_farm), 4),
        "all_spearman": round(float(rho_all), 4),
    }
    print(
        f"{name:45s} | farm={res['n_farm_rows']:3d} | "
        f"farm_acc={res['farm_acc']:.4f} farm_f1={res['farm_f1']:.4f} "
        f"poly_avg={res['poly_avg_farm_acc']:.4f} | all_acc={res['all_acc']:.4f} "
        f"mae={res['farm_mae_dsm']:.2f} rho={res['farm_spearman']:.4f}",
        flush=True,
    )
    return res


def main() -> None:
    df = pd.read_csv(IN_CSV)
    clean_df = df[df["soil_code500k_label"] != "Misc"].reset_index(drop=True)
    clean_df.to_csv(CLEAN_CSV, index=False)

    farm_cap = clean_df[clean_df["is_farmland"]].groupby("polygon_id", group_keys=False).head(25)
    capped_df = pd.concat([clean_df[~clean_df["is_farmland"]], farm_cap], ignore_index=True)

    print(f"Clean (no-Misc) rows: {len(clean_df)} ({clean_df['is_farmland'].sum()} farmland)")
    print(f"Clean + capped (<=25/poly) rows: {len(capped_df)} ({capped_df['is_farmland'].sum()} farmland)")

    results = [
        eval_leakfree(clean_df, OPEN_GLOBAL_COLS, "Clean_OpenGlobal_XGB (no ADSDI)"),
        eval_leakfree(clean_df, ALL_COLS, "Clean_All_XGB (65 feats)"),
        eval_leakfree(clean_df, ALL_COLS, "Clean_All_XGB_Top25_InFold", top_k_inside_fold=25),
        eval_leakfree(clean_df, ALL_COLS, "Clean_All_XGB_Top30_InFold", top_k_inside_fold=30),
        eval_leakfree(clean_df, ALL_COLS, "Clean_All_XGB+LGB_Top30_InFold", top_k_inside_fold=30, use_blend=True),
        eval_leakfree(capped_df, ALL_COLS, "Capped25_All_XGB (65 feats)"),
        eval_leakfree(capped_df, ALL_COLS, "Capped25_All_XGB_Top25_InFold", top_k_inside_fold=25),
        eval_leakfree(capped_df, ALL_COLS, "Capped25_All_XGB+LGB_Top25_InFold", top_k_inside_fold=25, use_blend=True),
    ]

    OUT_JSON.write_text(json.dumps(results, indent=2))
    print(f"\nSaved {CLEAN_CSV} and {OUT_JSON}")


if __name__ == "__main__":
    main()
