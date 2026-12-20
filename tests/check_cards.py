"""Validate self-contained profile SVGs, their themed pairing, and README wiring."""
import re
import unittest
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "profile/cards"
SVG = "{http://www.w3.org/2000/svg}"
CARDS = ("header", "about", "stack", "stats", "languages", "streak", "projects",
         "project-0", "project-1", "project-2", "footer")
MODES = ("dark", "light")

class ProfileCards(unittest.TestCase):
    def test_card_set(self):
        self.assertEqual({p.name for p in OUT.glob("*.svg")},
                         {f"{card}-{mode}.svg" for card in CARDS for mode in MODES})

    def test_card_safety_and_accessibility(self):
        for card in CARDS:
            for mode in MODES:
                with self.subTest(card=card, mode=mode):
                    path = OUT / f"{card}-{mode}.svg"
                    self.assertLess(path.stat().st_size, 200_000)
                    text = path.read_text(encoding="utf-8")
                    root = ElementTree.fromstring(text)
                    self.assertEqual(root.tag, SVG + "svg")
                    self.assertIsNotNone(root.find(SVG + "title"))
                    self.assertTrue(root.get("aria-label") or root.get("aria-labelledby"))
                    self.assertTrue(all(float(x) > 0 for x in root.get("viewBox").split()[2:]))
                    self.assertNotRegex(text, r"(?i)<!DOCTYPE|<!ENTITY|@import|url\(\s*['\"]?(?!#)[a-z][a-z0-9+.-]*:")
                    ids = []
                    for node in root.iter():
                        self.assertNotIn(node.tag, {SVG + n for n in ("script", "image", "foreignObject", "iframe")})
                        for key, value in node.attrib.items():
                            attr = key.rsplit("}", 1)[-1].lower()
                            self.assertFalse(attr.startswith("on"), key)
                            if attr in {"href", "src"}:
                                self.assertTrue(value.startswith("#"), value)
                        if node.get("id"):
                            ids.append(node.get("id"))
                    self.assertEqual(len(ids), len(set(ids)))
                    if re.search(r"\banimation\s*:", text):
                        self.assertRegex(text, r"prefers-reduced-motion\s*:\s*reduce")

    def test_themes_are_distinct_and_same_geometry(self):
        for card in CARDS:
            with self.subTest(card=card):
                a, b = [(OUT / f"{card}-{mode}.svg").read_text(encoding="utf-8") for mode in MODES]
                self.assertNotEqual(a, b)
                self.assertEqual(ElementTree.fromstring(a).get("viewBox"),
                                 ElementTree.fromstring(b).get("viewBox"))

    def test_readme_references_every_theme_pair(self):
        data = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(len(re.findall(r"<picture\b", data)), len(CARDS))
        for card in CARDS:
            for mode in MODES:
                self.assertIn(f"profile/cards/{card}-{mode}.svg", data)
        self.assertEqual(len(re.findall(r'<img\b[^>]*\balt="[^"]+"', data)), len(CARDS))
        self.assertNotRegex(data, r"(?i)\bsample data\b|<script\b")

if __name__ == "__main__":
    unittest.main()
