"""Train, verify, and export the Al Dhafra XGBoost salinity models and farm plot catalog to Android assets."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score, f1_score, mean_absolute_error
from sklearn.model_selection import StratifiedGroupKFold
from xgboost import XGBClassifier, XGBRegressor

sys.path.insert(0, str(Path(__file__).resolve().parent))
from train_clean_farmland_xgb import ALL_COLS

DATASET_DIR = Path(__file__).resolve().parent
CSV_PATH = DATASET_DIR / "al_dhafra_clean_farmland_dataset.csv"
ASSETS_DIR = DATASET_DIR.parent / "waha" / "app" / "src" / "main" / "assets"

TOP25_FEATURES = [
    "SI3", "dem_tpi_1500m", "soil_code500k", "sg_cec_0_5", "SI2",
    "sg_sand_0_5", "B08", "BI", "sg_ph_0_5", "dem_elev_m",
    "lst_win_c", "gw_salinity_max", "agri_suit_rating", "gw_salinity_min",
    "modis_lst_day_c", "lst_delta_c", "sg_clay_0_5", "B03", "s1_vh_db",
    "modis_diurnal_c", "dem_above_min_1500m", "NDSI_SWIR_sum", "sg_silt_0_5",
    "modis_lst_night_c", "SI_SWIR",
]


def _compact_tree(node: dict, feature_map: dict[str, int]) -> dict:
    """Convert XGBoost JSON dump tree into compact array/object for fast JS evaluation."""
    if "leaf" in node:
        return {"l": round(float(node["leaf"]), 7)}
    split_name = node["split"]
    f_idx = feature_map[split_name] if split_name in feature_map else int(split_name[1:])
    children = {c["nodeid"]: c for c in node["children"]}
    yes_id = node["yes"]
    no_id = node["no"]
    miss_id = node["missing"]
    return {
        "f": f_idx,
        "t": float(node["split_condition"]),
        "m": 1 if miss_id == yes_id else 0,
        "y": _compact_tree(children[yes_id], feature_map),
        "n": _compact_tree(children[no_id], feature_map),
    }


def _eval_compact_tree(tree: dict, x: np.ndarray) -> float:
    node = tree
    while "l" not in node:
        v = x[node["f"]]
        if np.isnan(v):
            node = node["y"] if node["m"] == 1 else node["n"]
        elif v < node["t"]:
            node = node["y"]
        else:
            node = node["n"]
    return float(node["l"])


def _predict_clf_compact(trees: list[dict], n_classes: int, base_margin: float, X: np.ndarray) -> np.ndarray:
    n_trees_per_cls = len(trees) // n_classes
    out = np.zeros((len(X), n_classes), dtype=np.float64)
    for i in range(len(X)):
        logits = np.full(n_classes, base_margin, dtype=np.float64)
        for t_idx, tree in enumerate(trees):
            cls_idx = t_idx % n_classes
            logits[cls_idx] += _eval_compact_tree(tree, X[i])
        logits -= np.max(logits)
        exps = np.exp(logits)
        out[i] = exps / np.sum(exps)
    return out


def _predict_reg_compact(trees: list[dict], base_margin: float, X: np.ndarray) -> np.ndarray:
    out = np.empty(len(X), dtype=np.float64)
    for i in range(len(X)):
        s = base_margin
        for tree in trees:
            s += _eval_compact_tree(tree, X[i])
        out[i] = np.clip(np.expm1(s), 0.0, 60.0)
    return out


def build_farm_catalog(df: pd.DataFrame) -> dict:
    """Select real Al Dhafra agricultural clusters and real plot vectors (no pre-baked predictions)."""
    farm_df = df[df["is_farmland"]].copy()
    hubs = [
        {
            "id": "liwa_oasis",
            "name": {"en": "Liwa Oasis Farm", "ar": "مزرعة واحة ليوا", "hi": "लिवा ओएसिस फ़ार्म"},
            "area": {"en": "Liwa · Al Dhafra", "ar": "ليوا · الظفرة", "hi": "लिवा · अल धफ़रा"},
            "center": [53.775, 23.150],
            "bbox": [53.68, 23.06, 53.85, 23.22],
            "defaultCrop": "date_palm",
            "defaultIrrigation": "drip",
        },
        {
            "id": "madinat_zayed",
            "name": {"en": "Madinat Zayed Plots", "ar": "حقول مدينة زايد", "hi": "मदीनत ज़ायद खेत"},
            "area": {"en": "Madinat Zayed · Al Dhafra", "ar": "مدينة زايد · الظفرة", "hi": "मदीनत ज़ायद · अल धफ़रा"},
            "center": [53.720, 23.820],
            "bbox": [53.50, 23.70, 53.80, 24.06],
            "defaultCrop": "alfalfa",
            "defaultIrrigation": "drip",
        },
        {
            "id": "ghayathi_belt",
            "name": {"en": "Ghayathi Irrigated Fields", "ar": "مزارع غياثي", "hi": "ग़याथी सिंचित खेत"},
            "area": {"en": "Ghayathi · Al Dhafra", "ar": "غياثي · الظفرة", "hi": "ग़याथी · अल धफ़रा"},
            "center": [53.150, 24.000],
            "bbox": [52.95, 23.92, 53.32, 24.10],
            "defaultCrop": "vegetables",
            "defaultIrrigation": "sprinkler",
        },
        {
            "id": "al_sila",
            "name": {"en": "Al Sila Western Plots", "ar": "مزارع السلع الغربية", "hi": "अल सिला पश्चिमी खेत"},
            "area": {"en": "Al Sila · Al Dhafra", "ar": "السلع · الظفرة", "hi": "अल सिला · अल धफ़रा"},
            "center": [51.745, 24.095],
            "bbox": [51.65, 24.00, 51.82, 24.20],
            "defaultCrop": "date_palm",
            "defaultIrrigation": "flood",
        },
    ]

    plot_labels = [
        {"en": "North plot", "ar": "الحقل الشمالي", "hi": "उत्तरी हिस्सा"},
        {"en": "East plot", "ar": "الحقل الشرقي", "hi": "पूर्वी हिस्सा"},
        {"en": "South plot", "ar": "الحقل الجنوبي", "hi": "दक्षिणी हिस्सा"},
        {"en": "West plot", "ar": "الحقل الغربي", "hi": "पश्चिमी हिस्सा"},
        {"en": "Center plot", "ar": "الحقل الأوسط", "hi": "मध्य हिस्सा"},
    ]

    farms_out = []
    for hub in hubs:
        lon_min, lat_min, lon_max, lat_max = hub["bbox"]
        sub = farm_df[
            (farm_df["lon"] >= lon_min)
            & (farm_df["lon"] <= lon_max)
            & (farm_df["lat"] >= lat_min)
            & (farm_df["lat"] <= lat_max)
        ].copy()

        # Pick up to 5 real plots spanning available salinity tiers in that hub
        chosen = []
        used_oids = set()
        for target_tier in [2, 1, 0, 1, 0]:
            if len(chosen) >= 5:
                break
            cand = sub[(sub["tier3"] == target_tier) & (~sub["polygon_id"].isin(used_oids))]
            if cand.empty:
                cand = sub[~sub["polygon_id"].isin(used_oids)]
            if cand.empty:
                cand = sub
            if cand.empty:
                continue
            # Prefer actively farmed / moderate NDVI points
            row = cand.sort_values("NDVI", ascending=False).iloc[0]
            used_oids.add(int(row["polygon_id"]))
            idx = len(chosen)
            feats = [
                None if pd.isna(row[c]) else round(float(row[c]), 5)
                for c in TOP25_FEATURES
            ]
            chosen.append(
                {
                    "id": f"{hub['id']}_p{idx + 1}",
                    "name": plot_labels[idx],
                    "lon": round(float(row["lon"]), 5),
                    "lat": round(float(row["lat"]), 5),
                    "ndvi": round(float(row["NDVI"]), 3),
                    "ndwi": round(float(row["NDWI"]), 3),
                    "sceneDate": str(row["scene_date"]),
                    "landType": str(row["land_type"]),
                    "features": feats,
                }
            )

        farms_out.append(
            {
                "id": hub["id"],
                "name": hub["name"],
                "area": hub["area"],
                "center": hub["center"],
                "defaultCrop": hub["defaultCrop"],
                "defaultIrrigation": hub["defaultIrrigation"],
                "plots": chosen,
            }
        )

    # Also build a compact Al Dhafra spatial lookup grid (~180 real points across the region)
    # for live GPS coordinate scanning anywhere in Al Dhafra
    grid_pts = []
    sampled_grid = df.groupby("polygon_id", group_keys=False).head(1).head(220)
    for _, row in sampled_grid.iterrows():
        grid_pts.append(
            {
                "lon": round(float(row["lon"]), 4),
                "lat": round(float(row["lat"]), 4),
                "ndvi": round(float(row["NDVI"]), 3),
                "ndwi": round(float(row["NDWI"]), 3),
                "sceneDate": str(row["scene_date"]),
                "features": [
                    None if pd.isna(row[c]) else round(float(row[c]), 5)
                    for c in TOP25_FEATURES
                ],
            }
        )

    return {"farms": farms_out, "spatialGrid": grid_pts}


def main() -> None:
    df = pd.read_csv(CSV_PATH)
    farm_cap = df[df["is_farmland"]].groupby("polygon_id", group_keys=False).head(25)
    capped = pd.concat([df[~df["is_farmland"]], farm_cap], ignore_index=True)

    X = capped[TOP25_FEATURES].to_numpy(np.float32)
    y = capped["tier3"].to_numpy()
    y_ece = capped["ece_midpoint_dsm"].to_numpy(float)
    groups = capped["polygon_id"].to_numpy()
    fm = capped["is_farmland"].to_numpy()

    # Compact hyperparameters (fast mobile JSON size + strong generalization)
    clf_params = dict(
        n_estimators=180,
        learning_rate=0.05,
        max_depth=4,
        min_child_weight=3,
        subsample=0.8,
        colsample_bytree=0.75,
        reg_alpha=0.2,
        reg_lambda=3.0,
        base_score=0.5,
    )
    reg_params = dict(
        n_estimators=180,
        learning_rate=0.05,
        max_depth=4,
        min_child_weight=3,
        subsample=0.8,
        colsample_bytree=0.75,
        reg_alpha=0.2,
        reg_lambda=3.0,
    )

    # Verify polygon-grouped CV before final export fit
    oof_p = np.zeros((len(capped), 3))
    oof_ece = np.empty_like(y_ece)
    for i, (tr, va) in enumerate(StratifiedGroupKFold(n_splits=5).split(capped, y, groups)):
        c = XGBClassifier(**clf_params, eval_metric="mlogloss", n_jobs=1, random_state=42 + i).fit(X[tr], y[tr])
        oof_p[va] = c.predict_proba(X[va])
        r = XGBRegressor(**reg_params, n_jobs=1, random_state=42 + i).fit(X[tr], np.log1p(y_ece[tr]))
        oof_ece[va] = np.clip(np.expm1(r.predict(X[va])), 0.0, 60.0)

    pred = oof_p.argmax(axis=1)
    print(
        f"Mobile Model 5-Fold CV (capped): farm_acc={accuracy_score(y[fm], pred[fm]):.4f}, "
        f"farm_f1={f1_score(y[fm], pred[fm], average='macro'):.4f}, "
        f"all_acc={accuracy_score(y, pred):.4f}, farm_mae={mean_absolute_error(y_ece[fm], oof_ece[fm]):.2f} dS/m"
    )

    # Fit final models on full capped dataset
    clf_final = XGBClassifier(**clf_params, eval_metric="mlogloss", n_jobs=1, random_state=42).fit(X, y)
    reg_final = XGBRegressor(**reg_params, n_jobs=1, random_state=42).fit(X, np.log1p(y_ece))

    # Extract exact base_margin from booster config
    clf_cfg = json.loads(clf_final.get_booster().save_config())
    reg_cfg = json.loads(reg_final.get_booster().save_config())
    clf_base_raw = float(clf_cfg["learner"]["learner_model_param"]["base_score"].strip("[]").split(",")[0])
    # For multi:softprob, XGBoost internal margin init is 0.0 when base_score=0.5? Verify directly!
    reg_base_raw = float(reg_cfg["learner"]["learner_model_param"]["base_score"].strip("[]").split(",")[0])

    fmap = {f"f{i}": i for i in range(len(TOP25_FEATURES))}
    clf_trees = [_compact_tree(json.loads(s), fmap) for s in clf_final.get_booster().get_dump(dump_format="json")]
    reg_trees = [_compact_tree(json.loads(s), fmap) for s in reg_final.get_booster().get_dump(dump_format="json")]

    # Test which base_margin matches XGBoost predict_proba / predict exactly
    p_sklearn = clf_final.predict_proba(X[:50])
    p_zero = _predict_clf_compact(clf_trees, 3, 0.0, X[:50])
    p_cfg = _predict_clf_compact(clf_trees, 3, clf_base_raw, X[:50])
    clf_base = 0.0 if np.max(np.abs(p_sklearn - p_zero)) < np.max(np.abs(p_sklearn - p_cfg)) else clf_base_raw
    clf_diff = np.max(np.abs(p_sklearn - _predict_clf_compact(clf_trees, 3, clf_base, X[:50])))

    r_sklearn = np.clip(np.expm1(reg_final.predict(X[:50])), 0.0, 60.0)
    r_zero = _predict_reg_compact(reg_trees, 0.0, X[:50])
    r_cfg = _predict_reg_compact(reg_trees, reg_base_raw, X[:50])
    reg_base = reg_base_raw if np.max(np.abs(r_sklearn - r_cfg)) < np.max(np.abs(r_sklearn - r_zero)) else 0.0
    reg_diff = np.max(np.abs(r_sklearn - _predict_reg_compact(reg_trees, reg_base, X[:50])))

    print(f"Verification max diff: classifier={clf_diff:.2e} (base={clf_base}), regressor={reg_diff:.2e} (base={reg_base})")
    assert clf_diff < 1e-4 and reg_diff < 1e-3, "Tree export verification mismatch!"

    feature_medians = [round(float(np.nanmedian(X[:, i])), 5) for i in range(len(TOP25_FEATURES))]
    model_payload = {
        "features": TOP25_FEATURES,
        "featureMedians": feature_medians,
        "classes": ["low", "moderate", "high"],
        "cvMetrics": {
            "farmlandAccuracy": round(float(accuracy_score(y[fm], pred[fm])), 4),
            "farmlandMacroF1": round(float(f1_score(y[fm], pred[fm], average="macro")), 4),
            "overallAccuracy": round(float(accuracy_score(y, pred)), 4),
            "farmlandMaeDsm": round(float(mean_absolute_error(y_ece[fm], oof_ece[fm])), 2),
        },
        "classifier": {
            "nClasses": 3,
            "baseMargin": clf_base,
            "trees": clf_trees,
        },
        "regressor": {
            "baseMargin": reg_base,
            "trees": reg_trees,
        },
    }

    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    model_path = ASSETS_DIR / "xgb_model.json"
    farms_path = ASSETS_DIR / "al_dhafra_farms.json"
    model_path.write_text(json.dumps(model_payload, separators=(",", ":")))
    farms_payload = build_farm_catalog(df)
    farms_path.write_text(json.dumps(farms_payload, separators=(",", ":")))

    print(f"Exported {model_path} ({model_path.stat().st_size / 1024:.1f} KB)")
    print(f"Exported {farms_path} ({farms_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
