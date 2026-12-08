"""Fossil analogue boundary and full-assemblage regression checks."""
import os
import unittest
from unittest.mock import patch

import pandas as pd

os.environ.pop("DATABASE_URL", None)
from backend.handlers import explorer
from backend.schemas.requests import FossilAnalogueRequest


class FossilAnalogueTests(unittest.TestCase):
    def test_category_boundaries(self):
        for distance, category in [(0, "excellent"), (.29999, "excellent"),
                                   (.30, "very_good"), (.37999, "very_good"),
                                   (.38, "good"), (.44999, "good"),
                                   (.45, "possible"), (.53999, "possible"),
                                   (.54, None), (1, None)]:
            with self.subTest(distance=distance):
                self.assertEqual(explorer.fossil_analogue_class(distance), category)

    def test_counts_are_cumulative_across_candidates_and_match_limit(self):
        profiles = pd.DataFrame([
            {"sampleid": 1, "lumped_taxon": "A", "percentage": 100},
            {"sampleid": 2, "lumped_taxon": "A", "percentage": 50},
            {"sampleid": 2, "lumped_taxon": "B", "percentage": 50},
            {"sampleid": 3, "lumped_taxon": "B", "percentage": 100},
        ])
        metadata = pd.DataFrame({"sampleid": [1, 2, 3]})
        request = FossilAnalogueRequest(sampleids=[1, 2, 3, 4],
                                       composition=[{"taxon": "A", "percentage": 100}], limit=1)
        with patch.object(explorer, "taxon_profiles_df", profiles), patch.object(explorer, "df", metadata):
            result = explorer.fossil_modern_analogues(request)
        self.assertEqual(len(result["matches"]), 1)
        self.assertEqual(result["candidate_count"], 3)
        self.assertEqual(result["excluded_candidate_count"], 1)
        self.assertEqual(result["category_counts"], {
            "excellent": 1, "very_good": 1, "good": 1, "possible": 2})
        self.assertEqual(result["good_or_better_count"], 1)
        with patch.object(explorer, "taxon_profiles_df", profiles), patch.object(explorer, "df", metadata):
            request.limit = 10
            result = explorer.fossil_modern_analogues(request)
        self.assertEqual([match["sampleid"] for match in result["matches"]], [1, 2])

    def test_empty_fossil_composition_is_rejected(self):
        result = explorer.fossil_modern_analogues(FossilAnalogueRequest(composition=[]))
        self.assertIn("error", result)
        self.assertEqual(result["matches"], [])

    def test_selected_modern_variants_are_summed_before_distance(self):
        profiles = pd.DataFrame([
            {"sampleid": 1, "lumped_taxon": "Alabasta militaris", "percentage": 30},
            {"sampleid": 1, "lumped_taxon": "Alabasta militaris-type", "percentage": 50},
            {"sampleid": 1, "lumped_taxon": "Other", "percentage": 20},
        ])
        request = FossilAnalogueRequest(sampleids=[1], composition=[
            {"taxon": "Alabasta militaris", "percentage": 80,
             "modern_taxa": ["Alabasta militaris", "Alabasta militaris-type"]},
            {"taxon": "Other", "percentage": 20, "modern_taxa": ["Other"]},
        ])
        with patch.object(explorer, "taxon_profiles_df", profiles), patch.object(explorer, "df", pd.DataFrame({"sampleid": [1]})):
            result = explorer.fossil_modern_analogues(request)
        self.assertAlmostEqual(result["matches"][0]["bray_curtis"], 0)
        composition = {item["lumped_taxon"]: item["percentage"] for item in result["matches"][0]["composition"]}
        self.assertEqual(composition["Alabasta militaris"], 80)
        self.assertEqual(composition["Other"], 20)

    def test_duplicate_modern_group_membership_is_rejected(self):
        request = FossilAnalogueRequest(composition=[
            {"taxon": "A", "percentage": 50, "modern_taxa": ["Shared"]},
            {"taxon": "B", "percentage": 50, "modern_taxa": ["Shared"]},
        ])
        result = explorer.fossil_modern_analogues(request)
        self.assertIn("multiple fossil groups", result["error"])

    def test_zero_abundance_groups_and_unmapped_modern_names_are_retained(self):
        profiles = pd.DataFrame([
            {"sampleid": 1, "lumped_taxon": "Variant A", "percentage": 50},
            {"sampleid": 1, "lumped_taxon": "Variant B", "percentage": 25},
            {"sampleid": 1, "lumped_taxon": "A", "percentage": 25},
        ])
        request = FossilAnalogueRequest(sampleids=[1], composition=[
            {"taxon": "A", "percentage": 100, "modern_taxa": ["Variant A"]},
            {"taxon": "B", "percentage": 0, "modern_taxa": ["Variant B"]},
        ])
        with patch.object(explorer, "taxon_profiles_df", profiles), patch.object(explorer, "df", pd.DataFrame({"sampleid": [1]})):
            result = explorer.fossil_modern_analogues(request)
        self.assertAlmostEqual(result["matches"][0]["bray_curtis"], .5)
