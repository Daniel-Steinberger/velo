import { describe, it, expect } from "vitest";
import {
  COLOR_THEMES,
  DEFAULT_COLOR_THEME,
  getThemeById,
} from "./themes";

describe("themes", () => {
  it("all themes have unique IDs", () => {
    const ids = COLOR_THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("all themes have complete light and dark color sets", () => {
    const requiredKeys = ["accent", "accentHover", "accentLight", "bgSelected", "sidebarActive"];
    for (const theme of COLOR_THEMES) {
      for (const key of requiredKeys) {
        expect(theme.light).toHaveProperty(key);
        expect(theme.light[key as keyof typeof theme.light]).toBeTruthy();
        expect(theme.dark).toHaveProperty(key);
        expect(theme.dark[key as keyof typeof theme.dark]).toBeTruthy();
      }
    }
  });

  it("DEFAULT_COLOR_THEME is indigo", () => {
    expect(DEFAULT_COLOR_THEME).toBe("indigo");
  });

  it("getThemeById returns correct theme", () => {
    const rose = getThemeById("rose");
    expect(rose.id).toBe("rose");
    expect(rose.name).toBe("Rose");

    const emerald = getThemeById("emerald");
    expect(emerald.id).toBe("emerald");
  });

  it("getThemeById falls back to indigo for unknown ID", () => {
    const fallback = getThemeById("nonexistent");
    expect(fallback.id).toBe("indigo");
  });
});

describe("GNOME Adwaita theme", () => {
  const adwaita = COLOR_THEMES.find((t) => t.id === "adwaita");

  it("is available as a theme", () => {
    expect(adwaita).toBeDefined();
  });

  it("is the only theme that replaces surfaces, not just the accent", () => {
    expect(adwaita?.flat).toBe(true);
    const flatThemes = COLOR_THEMES.filter((t) => t.flat);
    expect(flatThemes).toHaveLength(1);
  });

  it("uses the GNOME blue in both variants", () => {
    expect(adwaita?.light.accent).toBe("#3584e4");
    // The dark variant lightens the accent so it stays readable on dark surfaces
    expect(adwaita?.dark.accent).not.toBe(adwaita?.light.accent);
  });

  it("is reachable through getThemeById", () => {
    expect(getThemeById("adwaita").id).toBe("adwaita");
  });

  it("leaves the other themes accent-only, so the swatch row stays accents", () => {
    for (const theme of COLOR_THEMES) {
      if (theme.id === "adwaita") continue;
      expect(theme.flat).toBeUndefined();
    }
  });
});
