"""Compare ML methodologies for Al Dhafra Sentinel-2 soil salinity prediction.

Evaluates linear, SVM, MLP, Random Forest, Extra Trees, HistGB, XGBoost, LightGBM,
and Ordinal Decomposition models under strict polygon-grouped cross-validation
(StratifiedGroupKFold on polygon_id) and spatial tile holdout (GroupKFold on mgrs_tile).
"""

from __future__ import annotations

import json
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.base import clone
from sklearn.ensemble import (
    ExtraTreesClassifier,
    ExtraTreesRegressor,
    HistGradientBoostingClassifier,
    HistGradientBoostingRegressor,
    RandomForestClassifier,
    RandomForestRegressor,
)
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score,
    balanced_accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    r2_score,
    root_mean_squared_error,
)
from sklearn.model_selection import GroupKFold, StratifiedGroupKFold
from sklearn.neural_network import MLPClassifier, MLPRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC, SVR
from lightgbm import LGBMClassifier, LGBMRegressor
from xgboost import XGBClassifier, XGBRegressor

warnings.filterwarnings("ignore")

DATASET_DIR = Path(__file__).resolve().parent
CSV_PATH = DATASET_DIR / "al_dhafra_sentinel2_salinity.csv"
RESULTS_PATH = DATASET_DIR / "model_comparison_results.json"

RAW_BANDS = ["B02", "B03", "B04", "B05", "B06", "B07", "B08", "B8A", "B11", "B12"]
INDICES = [
    "NDVI", "SAVI", "NDWI", "NDSI", "NDSI_SWIR",
    "SI1", "SI2", "SI3", "SI4", "SI_SWIR", "SWIR_ratio", "BI", "CRSI",
]
ALL_FEATURES = RAW_BANDS + INDICES

TIER3_NAMES = ["Low (<4 dS/m)", "Moderate (4-<16 dS/m)", "High (>=16 dS/m)"]
CLASS5_NAMES = ["<4 dS/m", "4-<8 dS/m", "8-<16 dS/m", "16-<40 dS/m", ">=40 dS/m"]


def make_targets(df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Build 3-tier, 5-class, and continuous log1p(ECe) targets."""
    rating = df["rating"].to_numpy()
    # 3-tier actionable alert classes: Low (<4), Moderate (4-<16), High (>=16)
    y_tier3 = np.where(rating <= 2, 0, np.where(rating <= 4, 1, 2))
    # 5-class (merges single-polygon rating 2 with rating 1 into <4 dS/m)
    y_class5 = np.where(rating <= 2, 0, rating - 2)
    y_ece = df["ece_midpoint_dsm"].to_numpy(dtype=np.float64)
    return y_tier3, y_class5, y_ece


def ece_to_tier3(ece: np.ndarray) -> np.ndarray:
    return np.where(ece < 4.0, 0, np.where(ece < 16.0, 1, 2))


def get_classifiers(seed: int = 42) -> dict[str, object]:
    return {
        "LogisticRegression": make_pipeline(
            StandardScaler(),
            LogisticRegression(max_iter=2000, class_weight="balanced", C=1.0, random_state=seed),
        ),
        "RBF-SVM": make_pipeline(
            StandardScaler(),
            SVC(C=3.0, kernel="rbf", class_weight="balanced", probability=True, random_state=seed),
        ),
        "MLP-NeuralNet": make_pipeline(
            StandardScaler(),
            MLPClassifier(
                hidden_layer_sizes=(64, 32),
                alpha=1e-2,
                early_stopping=True,
                max_iter=500,
                random_state=seed,
            ),
        ),
        "RandomForest": RandomForestClassifier(
            n_estimators=400, min_samples_leaf=3, class_weight="balanced_subsample", n_jobs=1, random_state=seed
        ),
        "ExtraTrees": ExtraTreesClassifier(
            n_estimators=400, min_samples_leaf=3, class_weight="balanced_subsample", n_jobs=1, random_state=seed
        ),
        "HistGradientBoosting": HistGradientBoostingClassifier(
            max_iter=250, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=15, class_weight="balanced", random_state=seed
        ),
        "XGBoost": XGBClassifier(
            n_estimators=300,
            learning_rate=0.05,
            max_depth=5,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_lambda=2.0,
            eval_metric="mlogloss",
            n_jobs=1,
            random_state=seed,
        ),
        "LightGBM": LGBMClassifier(
            n_estimators=300,
            learning_rate=0.05,
            num_leaves=31,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_lambda=2.0,
            class_weight="balanced",
            verbose=-1,
            n_jobs=1,
            random_state=seed,
        ),
    }


def get_regressors(seed: int = 42) -> dict[str, object]:
    return {
        "Ridge": make_pipeline(StandardScaler(), Ridge(alpha=1.0)),
        "RBF-SVR": make_pipeline(StandardScaler(), SVR(C=3.0, epsilon=0.1)),
        "MLP-Regressor": make_pipeline(
            StandardScaler(),
            MLPRegressor(hidden_layer_sizes=(64, 32), alpha=1e-2, early_stopping=True, max_iter=500, random_state=seed),
        ),
        "RandomForestReg": RandomForestRegressor(
            n_estimators=400, min_samples_leaf=3, n_jobs=1, random_state=seed
        ),
        "ExtraTreesReg": ExtraTreesRegressor(
            n_estimators=400, min_samples_leaf=3, n_jobs=1, random_state=seed
        ),
        "HistGBReg": HistGradientBoostingRegressor(
            max_iter=250, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=15, random_state=seed
        ),
        "XGBoostReg": XGBRegressor(
            n_estimators=300, learning_rate=0.05, max_depth=5, subsample=0.8, colsample_bytree=0.8, reg_lambda=2.0, n_jobs=1, random_state=seed
        ),
        "LightGBMReg": LGBMRegressor(
            n_estimators=300, learning_rate=0.05, num_leaves=31, subsample=0.8, colsample_bytree=0.8, reg_lambda=2.0, verbose=-1, n_jobs=1, random_state=seed
        ),
    }


def evaluate_classifiers(
    X: np.ndarray,
    y: np.ndarray,
    groups: np.ndarray,
    n_splits: int = 5,
    use_tile_groups: bool = False,
) -> tuple[pd.DataFrame, dict[str, np.ndarray]]:
    cv = GroupKFold(n_splits=n_splits) if use_tile_groups else StratifiedGroupKFold(n_splits=n_splits)
    splits = list(cv.split(X, y, groups))
    rows = []
    oof_preds: dict[str, np.ndarray] = {}

    for name, base_model in get_classifiers().items():
        oof = np.empty_like(y)
        fold_acc, fold_bacc, fold_f1 = [], [], []
        for tr, va in splits:
            model = clone(base_model)
            model.fit(X[tr], y[tr])
            pred = model.predict(X[va])
            oof[va] = pred
            fold_acc.append(accuracy_score(y[va], pred))
            fold_bacc.append(balanced_accuracy_score(y[va], pred))
            fold_f1.append(f1_score(y[va], pred, average="macro", zero_division=0))

        oof_preds[name] = oof
        rows.append({
            "model": name,
            "oof_accuracy": round(float(accuracy_score(y, oof)), 4),
            "oof_balanced_acc": round(float(balanced_accuracy_score(y, oof)), 4),
            "oof_macro_f1": round(float(f1_score(y, oof, average="macro", zero_division=0)), 4),
            "mean_fold_f1": round(float(np.mean(fold_f1)), 4),
            "std_fold_f1": round(float(np.std(fold_f1)), 4),
        })

    res = pd.DataFrame(rows).sort_values("oof_macro_f1", ascending=False).reset_index(drop=True)
    return res, oof_preds


def evaluate_ordinal_decomposition(
    X: np.ndarray,
    y_class5: np.ndarray,
    y_tier3: np.ndarray,
    groups: np.ndarray,
    n_splits: int = 5,
) -> dict:
    """Frank & Hall ordinal binary decomposition over the 5 ordered salinity classes."""
    cv = StratifiedGroupKFold(n_splits=n_splits)
    splits = list(cv.split(X, y_class5, groups))
    k_classes = 5
    oof_probs = np.zeros((len(y_class5), k_classes), dtype=np.float64)

    for tr, va in splits:
        # Train K-1 binary classifiers for P(y > k)
        gt_probs = np.zeros((len(va), k_classes - 1), dtype=np.float64)
        for k in range(k_classes - 1):
            y_bin = (y_class5[tr] > k).astype(int)
            clf = XGBClassifier(
                n_estimators=250, learning_rate=0.05, max_depth=5, subsample=0.8,
                colsample_bytree=0.8, reg_lambda=2.0, eval_metric="logloss", n_jobs=1, random_state=42 + k
            )
            clf.fit(X[tr], y_bin)
            gt_probs[:, k] = clf.predict_proba(X[va])[:, 1]

        # Enforce monotonicity across thresholds
        for k in range(1, k_classes - 1):
            gt_probs[:, k] = np.minimum(gt_probs[:, k], gt_probs[:, k - 1])

        probs = np.zeros((len(va), k_classes), dtype=np.float64)
        probs[:, 0] = 1.0 - gt_probs[:, 0]
        for k in range(1, k_classes - 1):
            probs[:, k] = np.maximum(gt_probs[:, k - 1] - gt_probs[:, k], 0.0)
        probs[:, k_classes - 1] = gt_probs[:, k_classes - 2]
        probs /= np.maximum(probs.sum(axis=1, keepdims=True), 1e-12)
        oof_probs[va] = probs

    pred_c5 = np.argmax(oof_probs, axis=1)
    # Collapse 5-class probabilities to 3-tier: Low(0), Mod(1+2), High(3+4)
    p_tier3 = np.column_stack([
        oof_probs[:, 0],
        oof_probs[:, 1] + oof_probs[:, 2],
        oof_probs[:, 3] + oof_probs[:, 4],
    ])
    pred_t3 = np.argmax(p_tier3, axis=1)
    return {
        "model": "OrdinalXGB (5->3)",
        "class5_accuracy": round(float(accuracy_score(y_class5, pred_c5)), 4),
        "class5_macro_f1": round(float(f1_score(y_class5, pred_c5, average="macro")), 4),
        "tier3_accuracy": round(float(accuracy_score(y_tier3, pred_t3)), 4),
        "tier3_macro_f1": round(float(f1_score(y_tier3, pred_t3, average="macro")), 4),
    }


def evaluate_regressors(
    X: np.ndarray,
    y_ece: np.ndarray,
    y_tier3: np.ndarray,
    groups: np.ndarray,
    n_splits: int = 5,
) -> pd.DataFrame:
    cv = StratifiedGroupKFold(n_splits=n_splits)
    splits = list(cv.split(X, y_tier3, groups))
    y_log = np.log1p(y_ece)
    rows = []

    for name, base_model in get_regressors().items():
        oof_log = np.empty_like(y_log)
        for tr, va in splits:
            model = clone(base_model)
            model.fit(X[tr], y_log[tr])
            oof_log[va] = model.predict(X[va])

        oof_ece = np.clip(np.expm1(oof_log), 0.0, 60.0)
        pred_t3 = ece_to_tier3(oof_ece)
        rho, _ = spearmanr(y_ece, oof_ece)
        rows.append({
            "model": name,
            "mae_dsm": round(float(mean_absolute_error(y_ece, oof_ece)), 3),
            "rmse_dsm": round(float(root_mean_squared_error(y_ece, oof_ece)), 3),
            "r2_log_ece": round(float(r2_score(y_log, oof_log)), 4),
            "spearman_rho": round(float(rho), 4),
            "mapped_tier3_acc": round(float(accuracy_score(y_tier3, pred_t3)), 4),
            "mapped_tier3_f1": round(float(f1_score(y_tier3, pred_t3, average="macro")), 4),
        })

    return pd.DataFrame(rows).sort_values("r2_log_ece", ascending=False).reset_index(drop=True)


def run_feature_ablation(df: pd.DataFrame, y_tier3: np.ndarray, groups: np.ndarray) -> pd.DataFrame:
    feature_sets = {
        "Raw_Bands_Only (10)": RAW_BANDS,
        "Spectral_Indices_Only (13)": INDICES,
        "Bands_plus_Indices (23)": ALL_FEATURES,
        "No_Veg_Indices (19, anti-NDVI-shortcut)": [
            c for c in ALL_FEATURES if c not in {"NDVI", "SAVI", "NDWI", "CRSI"}
        ],
    }
    rows = []
    cv = StratifiedGroupKFold(n_splits=5)
    for label, cols in feature_sets.items():
        X = df[cols].to_numpy(dtype=np.float64)
        for mname, base in [
            ("ExtraTrees", get_classifiers()["ExtraTrees"]),
            ("XGBoost", get_classifiers()["XGBoost"]),
        ]:
            oof = np.empty_like(y_tier3)
            for tr, va in cv.split(X, y_tier3, groups):
                m = clone(base)
                m.fit(X[tr], y_tier3[tr])
                oof[va] = m.predict(X[va])
            rows.append({
                "feature_set": label,
                "model": mname,
                "oof_accuracy": round(float(accuracy_score(y_tier3, oof)), 4),
                "oof_macro_f1": round(float(f1_score(y_tier3, oof, average="macro")), 4),
            })
    return pd.DataFrame(rows)


def main() -> None:
    df = pd.read_csv(CSV_PATH)
    y_tier3, y_class5, y_ece = make_targets(df)
    X_all = df[ALL_FEATURES].to_numpy(dtype=np.float64)
    poly_groups = df["polygon_id"].to_numpy()
    tile_groups = df["mgrs_tile"].to_numpy()

    print(f"Dataset: {len(df)} samples, {df['polygon_id'].nunique()} polygons, {df['mgrs_tile'].nunique()} tiles")
    print("3-tier counts:", dict(zip(TIER3_NAMES, np.bincount(y_tier3))))

    print("\n=== 1. 3-Tier Classification (Polygon-Grouped 5-Fold CV) ===")
    t3_res, t3_oof = evaluate_classifiers(X_all, y_tier3, poly_groups, n_splits=5)
    print(t3_res.to_string(index=False))

    best_t3_name = t3_res.iloc[0]["model"]
    print(f"\nBest 3-tier model ({best_t3_name}) classification report:")
    print(classification_report(y_tier3, t3_oof[best_t3_name], target_names=TIER3_NAMES, digits=3))
    print("Confusion matrix (rows=true, cols=pred):")
    print(confusion_matrix(y_tier3, t3_oof[best_t3_name]))

    print("\n=== 2. 5-Class Fine Classification (Polygon-Grouped 5-Fold CV) ===")
    c5_res, _ = evaluate_classifiers(X_all, y_class5, poly_groups, n_splits=5)
    print(c5_res.to_string(index=False))

    print("\n=== 3. Ordinal Binary Decomposition (XGBoost 5->3) ===")
    ord_res = evaluate_ordinal_decomposition(X_all, y_class5, y_tier3, poly_groups, n_splits=5)
    print(ord_res)

    print("\n=== 4. Continuous log1p(ECe) Regression (Polygon-Grouped 5-Fold CV) ===")
    reg_res = evaluate_regressors(X_all, y_ece, y_tier3, poly_groups, n_splits=5)
    print(reg_res.to_string(index=False))

    print("\n=== 5. Spatial Cross-Tile Generalization (3-Tier, GroupKFold by mgrs_tile) ===")
    tile_res, _ = evaluate_classifiers(X_all, y_tier3, tile_groups, n_splits=5, use_tile_groups=True)
    print(tile_res.to_string(index=False))

    print("\n=== 6. Feature Set Ablation (3-Tier, Polygon-Grouped 5-Fold CV) ===")
    abl_res = run_feature_ablation(df, y_tier3, poly_groups)
    print(abl_res.to_string(index=False))

    # Top-10 feature importances from full-data best tree classifier
    best_tree = clone(get_classifiers()[best_t3_name])
    if hasattr(best_tree, "feature_importances_"):
        best_tree.fit(X_all, y_tier3)
        imp = pd.Series(best_tree.feature_importances_, index=ALL_FEATURES).sort_values(ascending=False)
        print(f"\nTop 10 feature importances ({best_t3_name}):")
        print(imp.head(10).round(4).to_string())
        top_imp = imp.head(10).round(4).to_dict()
    else:
        top_imp = {}

    summary = {
        "tier3_polygon_cv": t3_res.to_dict(orient="records"),
        "class5_polygon_cv": c5_res.to_dict(orient="records"),
        "ordinal_xgb": ord_res,
        "regression_polygon_cv": reg_res.to_dict(orient="records"),
        "tier3_tile_cv": tile_res.to_dict(orient="records"),
        "feature_ablation": abl_res.to_dict(orient="records"),
        "top_feature_importances": top_imp,
    }
    RESULTS_PATH.write_text(json.dumps(summary, indent=2))
    print(f"\nSaved full metrics to {RESULTS_PATH}")


if __name__ == "__main__":
    main()
