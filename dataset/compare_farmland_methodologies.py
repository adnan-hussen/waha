"""Compare farmland oversampling and data incorporation methodologies using XGBoost.

All methodologies are evaluated on identical polygon-grouped 5-fold CV splits
(StratifiedGroupKFold on polygon_id) across three held-out slices:
  1) Farmland-domain pixels (WorldCover cropland/grassland/palm + inter-row)
  2) Actively vegetated pixels (NDVI > 0.20)
  3) All Al Dhafra samples (farmland + desert background)
"""

from __future__ import annotations

import json
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.metrics import (
    accuracy_score,
    balanced_accuracy_score,
    classification_report,
    f1_score,
    mean_absolute_error,
)
from sklearn.model_selection import StratifiedGroupKFold
from xgboost import XGBClassifier, XGBRegressor

warnings.filterwarnings("ignore")

DATASET_DIR = Path(__file__).resolve().parent
DESERT_CSV = DATASET_DIR / "al_dhafra_sentinel2_salinity.csv"
FARMLAND_CSV = DATASET_DIR / "al_dhafra_farmland_sentinel2.csv"
OUT_JSON = DATASET_DIR / "farmland_methodology_comparison.json"

RAW_BANDS = ["B02", "B03", "B04", "B05", "B06", "B07", "B08", "B8A", "B11", "B12"]
INDICES = [
    "NDVI", "SAVI", "NDWI", "NDSI", "NDSI_SWIR",
    "SI1", "SI2", "SI3", "SI4", "SI_SWIR", "SWIR_ratio", "BI", "CRSI",
]
ALL_FEATURES = RAW_BANDS + INDICES
NO_VEG_FEATURES = [c for c in ALL_FEATURES if c not in {"NDVI", "SAVI", "NDWI", "CRSI"}]
TIER3_NAMES = ["Low (<4 dS/m)", "Moderate (4-<16 dS/m)", "High (>=16 dS/m)"]


def make_xgb_clf(seed: int = 42) -> XGBClassifier:
    return XGBClassifier(
        n_estimators=300,
        learning_rate=0.05,
        max_depth=5,
        subsample=0.8,
        colsample_bytree=0.8,
        reg_lambda=2.0,
        eval_metric="mlogloss",
        n_jobs=1,
        random_state=seed,
    )


def make_xgb_reg(seed: int = 42) -> XGBRegressor:
    return XGBRegressor(
        n_estimators=300,
        learning_rate=0.05,
        max_depth=5,
        subsample=0.8,
        colsample_bytree=0.8,
        reg_lambda=2.0,
        n_jobs=1,
        random_state=seed,
    )


def load_combined() -> pd.DataFrame:
    desert = pd.read_csv(DESERT_CSV)
    desert["sample_source"] = "desert_background"
    desert["wc_class"] = -1

    farm = pd.read_csv(FARMLAND_CSV)
    df = pd.concat([desert, farm], ignore_index=True)
    rating = df["rating"].to_numpy()
    df["tier3"] = np.where(rating <= 2, 0, np.where(rating <= 4, 1, 2))
    df["is_farmland"] = df["sample_source"] != "desert_background"
    df["is_wc_direct"] = df["sample_source"].isin(["wc_cropland", "wc_grassland", "wc_tree_palm"])
    return df


def compute_slice_metrics(y_true: np.ndarray, y_pred: np.ndarray, mask: np.ndarray, prefix: str) -> dict:
    yt, yp = y_true[mask], y_pred[mask]
    per_cls = f1_score(yt, yp, labels=[0, 1, 2], average=None, zero_division=0)
    return {
        f"{prefix}_acc": round(float(accuracy_score(yt, yp)), 4),
        f"{prefix}_bacc": round(float(balanced_accuracy_score(yt, yp)), 4),
        f"{prefix}_f1": round(float(f1_score(yt, yp, average="macro", zero_division=0)), 4),
        f"{prefix}_f1_low": round(float(per_cls[0]), 4),
        f"{prefix}_f1_mod": round(float(per_cls[1]), 4),
        f"{prefix}_f1_high": round(float(per_cls[2]), 4),
    }


def main() -> None:
    df = load_combined()
    y = df["tier3"].to_numpy()
    y_ece = df["ece_midpoint_dsm"].to_numpy(dtype=np.float64)
    groups = df["polygon_id"].to_numpy()

    cv = StratifiedGroupKFold(n_splits=5)
    splits = list(cv.split(df, y, groups))

    farm_mask = df["is_farmland"].to_numpy()
    veg_mask = (df["NDVI"] > 0.20).to_numpy()
    all_mask = np.ones(len(df), dtype=bool)

    print(
        f"Combined dataset: {len(df)} rows ({farm_mask.sum()} farmland-domain, "
        f"{(~farm_mask).sum()} desert, {veg_mask.sum()} with NDVI>0.20), "
        f"{df['polygon_id'].nunique()} polygons"
    )
    print("Farmland-domain tier3 counts:", dict(zip(TIER3_NAMES, np.bincount(y[farm_mask]))))

    rng = np.random.default_rng(42)

    methodologies = [
        ("M0_Baseline_DesertOnly", ALL_FEATURES),
        ("M1_AlgoOversample_DesertOnly", ALL_FEATURES),
        ("M2_Add_WorldCover_Farmland", ALL_FEATURES),
        ("M3_Add_Farmland_Plus_InterRow", ALL_FEATURES),
        ("M4_Farmland_3x_Upweighted", ALL_FEATURES),
        ("M5_Farmland_Only_Training", ALL_FEATURES),
        ("M6_M4_AntiVegShortcut_NoNDVI", NO_VEG_FEATURES),
    ]

    summary_rows = []
    oof_store: dict[str, np.ndarray] = {}

    for mname, feat_cols in methodologies:
        X = df[feat_cols].to_numpy(dtype=np.float64)
        oof_pred = np.empty_like(y)
        oof_ece = np.empty_like(y_ece)
        train_sizes = []

        for fold_idx, (tr, va) in enumerate(splits):
            tr_df = df.iloc[tr]
            if mname == "M0_Baseline_DesertOnly":
                sel = ~tr_df["is_farmland"].to_numpy()
                X_tr, y_tr, ece_tr = X[tr][sel], y[tr][sel], y_ece[tr][sel]
                sw = None
            elif mname == "M1_AlgoOversample_DesertOnly":
                sel = ~tr_df["is_farmland"].to_numpy()
                X_base, y_base, ece_base = X[tr][sel], y[tr][sel], y_ece[tr][sel]
                # Oversample rare higher-NDVI rows in desert set 12x with slight Gaussian noise
                rare = tr_df[sel]["NDVI"].to_numpy() > 0.12
                if rare.sum() > 0:
                    X_rare = np.repeat(X_base[rare], 12, axis=0)
                    std = np.maximum(X_base.std(axis=0, keepdims=True) * 0.03, 1e-6)
                    X_rare = X_rare + rng.normal(0.0, std, size=X_rare.shape)
                    y_rare = np.repeat(y_base[rare], 12)
                    ece_rare = np.repeat(ece_base[rare], 12)
                    X_tr = np.vstack([X_base, X_rare])
                    y_tr = np.concatenate([y_base, y_rare])
                    ece_tr = np.concatenate([ece_base, ece_rare])
                else:
                    X_tr, y_tr, ece_tr = X_base, y_base, ece_base
                sw = None
            elif mname == "M2_Add_WorldCover_Farmland":
                sel = (~tr_df["is_farmland"].to_numpy()) | tr_df["is_wc_direct"].to_numpy()
                X_tr, y_tr, ece_tr = X[tr][sel], y[tr][sel], y_ece[tr][sel]
                sw = None
            elif mname == "M3_Add_Farmland_Plus_InterRow":
                X_tr, y_tr, ece_tr = X[tr], y[tr], y_ece[tr]
                sw = None
            elif mname in ("M4_Farmland_3x_Upweighted", "M6_M4_AntiVegShortcut_NoNDVI"):
                X_tr, y_tr, ece_tr = X[tr], y[tr], y_ece[tr]
                sw = np.where(tr_df["is_farmland"].to_numpy(), 3.0, 1.0)
            elif mname == "M5_Farmland_Only_Training":
                sel = tr_df["is_farmland"].to_numpy()
                X_tr, y_tr, ece_tr = X[tr][sel], y[tr][sel], y_ece[tr][sel]
                sw = None
            else:
                raise ValueError(mname)

            train_sizes.append(len(X_tr))
            clf = make_xgb_clf(42 + fold_idx)
            clf.fit(X_tr, y_tr, sample_weight=sw)
            oof_pred[va] = clf.predict(X[va])

            reg = make_xgb_reg(42 + fold_idx)
            reg.fit(X_tr, np.log1p(ece_tr), sample_weight=sw)
            oof_ece[va] = np.clip(np.expm1(reg.predict(X[va])), 0.0, 60.0)

        oof_store[mname] = oof_pred
        row = {"methodology": mname, "avg_train_rows": int(np.mean(train_sizes))}
        row.update(compute_slice_metrics(y, oof_pred, farm_mask, "farm"))
        row.update(compute_slice_metrics(y, oof_pred, veg_mask, "veg"))
        row.update(compute_slice_metrics(y, oof_pred, all_mask, "all"))
        rho_farm, _ = spearmanr(y_ece[farm_mask], oof_ece[farm_mask])
        row["farm_mae_dsm"] = round(float(mean_absolute_error(y_ece[farm_mask], oof_ece[farm_mask])), 2)
        row["farm_spearman"] = round(float(rho_farm), 4)
        summary_rows.append(row)

    res_df = pd.DataFrame(summary_rows)
    cols_view = [
        "methodology", "avg_train_rows",
        "farm_acc", "farm_f1", "farm_f1_low", "farm_f1_mod", "farm_f1_high",
        "veg_acc", "veg_f1", "all_acc", "all_f1", "farm_mae_dsm", "farm_spearman",
    ]
    print("\n=== XGBoost Farmland Methodology Comparison (Polygon-Grouped 5-Fold CV) ===")
    print(res_df[cols_view].to_string(index=False))

    best_row = res_df.sort_values("farm_f1", ascending=False).iloc[0]
    best_name = best_row["methodology"]
    print(f"\nBest on Held-Out Farmland Macro-F1: {best_name} (farm_f1={best_row['farm_f1']}, farm_acc={best_row['farm_acc']})")
    print(
        classification_report(
            y[farm_mask],
            oof_store[best_name][farm_mask],
            target_names=TIER3_NAMES,
            digits=3,
        )
    )

    OUT_JSON.write_text(json.dumps(summary_rows, indent=2))
    print(f"Saved comparison JSON to {OUT_JSON}")


if __name__ == "__main__":
    main()
