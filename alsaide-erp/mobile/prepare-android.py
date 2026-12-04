"""Applies the Alsaide ERP customisations to the Android project that `npx cap add android` generates.

Self-contained: writes the Java/XML files itself and renders the launcher icons from public/logo.svg,
so it needs no other files from the repository. Run from anywhere after `npx cap add android`.
"""
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "android" / "app"
RES = APP / "src" / "main" / "res"
JAVA = APP / "src" / "main" / "java" / "com" / "alsaide" / "erp"
ICON_WORK = ROOT / "android" / "icon-work"


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def replace(path: Path, old: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    if old not in text:
        sys.exit(f"prepare-android: '{old}' not found in {path}")
    path.write_text(text.replace(old, new, 1), encoding="utf-8")


# ---------- 1) Java: print plugin + activity that registers it ----------
write(JAVA / "PrintPlugin.java", """package com.alsaide.erp;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebView;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Prints the current page with the system print dialog (which can "Save as PDF"). */
@CapacitorPlugin(name = "Printer")
public class PrintPlugin extends Plugin {
    @PluginMethod
    public void print(PluginCall call) {
        final String name = call.getString("name", "document");
        getActivity().runOnUiThread(() -> {
            try {
                WebView webView = getBridge().getWebView();
                PrintManager manager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(name);
                PrintAttributes attrs = new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build();
                manager.print(name, adapter, attrs);
                call.resolve();
            } catch (Exception e) {
                call.reject("print failed: " + e.getMessage());
            }
        });
    }
}
""")
write(JAVA / "MainActivity.java", """package com.alsaide.erp;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PrintPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
""")

# ---------- 2) Icons rendered from public/logo.svg ----------
if not shutil.which("rsvg-convert"):
    subprocess.run(["sudo", "apt-get", "update", "-qq"], check=True)
    subprocess.run(["sudo", "apt-get", "install", "-y", "-qq", "librsvg2-bin"], check=True)

logo = (ROOT / "public" / "logo.svg").read_text(encoding="utf-8")
defs = re.search(r"<defs>.*?</defs>", logo, re.S).group(0)
glyph = "".join(re.findall(r"<path[^>]*/>|<circle[^>]*/>", logo))
NS = 'xmlns="http://www.w3.org/2000/svg"'
svgs = {
    "icon": logo,
    "round": f'<svg {NS} viewBox="0 0 64 64">{defs}<circle cx="32" cy="32" r="32" fill="url(#g)"/>{glyph}</svg>',
    # adaptive icon: the 64-unit logo fills the 72dp visible zone of the 108dp canvas
    "foreground": f'<svg {NS} viewBox="-16 -16 96 96">{glyph}</svg>',
    "background": f'<svg {NS} viewBox="-16 -16 96 96">{defs}<rect x="-16" y="-16" width="96" height="96" fill="url(#g)"/></svg>',
}
ICON_WORK.mkdir(parents=True, exist_ok=True)
for name, svg in svgs.items():
    write(ICON_WORK / f"{name}.svg", svg)


def render(svg: str, size: int, out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), str(ICON_WORK / f"{svg}.svg"), "-o", str(out)], check=True)


for density, legacy, adaptive in [("mdpi", 48, 108), ("hdpi", 72, 162), ("xhdpi", 96, 216), ("xxhdpi", 144, 324), ("xxxhdpi", 192, 432)]:
    folder = RES / f"mipmap-{density}"
    render("icon", legacy, folder / "ic_launcher.png")
    render("round", legacy, folder / "ic_launcher_round.png")
    render("foreground", adaptive, folder / "ic_launcher_foreground.png")
    render("background", adaptive, folder / "ic_launcher_background.png")
render("icon", 432, RES / "drawable-nodpi" / "splash_logo.png")
shutil.rmtree(ICON_WORK)

adaptive_xml = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
"""
write(RES / "mipmap-anydpi-v26" / "ic_launcher.xml", adaptive_xml)
write(RES / "mipmap-anydpi-v26" / "ic_launcher_round.xml", adaptive_xml)
bg = RES / "values" / "ic_launcher_background.xml"
if bg.exists():
    bg.unlink()

# ---------- 3) Splash and app name ----------
for png in RES.glob("drawable*/splash.png"):
    png.unlink()
write(RES / "drawable" / "splash.xml", """<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/splash_background"/>
    <item android:gravity="center" android:width="128dp" android:height="128dp" android:drawable="@drawable/splash_logo"/>
</layer-list>
""")
write(RES / "values" / "alsaide_colors.xml", """<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="splash_background">#EFEBE3</color>
</resources>
""")
write(RES / "values" / "strings.xml", """<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">السعيد ERP</string>
    <string name="title_activity_main">السعيد ERP</string>
    <string name="package_name">com.alsaide.erp</string>
    <string name="custom_url_scheme">com.alsaide.erp</string>
</resources>
""")

# ---------- 4) Gradle: version, minify + shrink, Arabic/English only, signing ----------
gradle = APP / "build.gradle"
run = os.environ.get("GITHUB_RUN_NUMBER", "1")
replace(gradle, "versionCode 1", f"versionCode {run}")
replace(gradle, 'versionName "1.0"', f'versionName "3.0.{run}"')
replace(gradle, "minifyEnabled false", "minifyEnabled true\n            shrinkResources true")
replace(gradle, "proguard-android.txt", "proguard-android-optimize.txt")
with gradle.open("a", encoding="utf-8") as f:
    f.write("""
// ---- Alsaide ERP ----
android {
    defaultConfig {
        resourceConfigurations += ["ar", "en"]
    }
    signingConfigs {
        release {
            storeFile file(System.getenv("ALSAIDE_KEYSTORE") ?: "release.jks")
            storePassword System.getenv("ALSAIDE_STORE_PASSWORD")
            keyAlias System.getenv("ALSAIDE_KEY_ALIAS")
            keyPassword System.getenv("ALSAIDE_KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
        }
    }
    dependenciesInfo {
        includeInApk false
        includeInBundle false
    }
}
""")

with (APP / "proguard-rules.pro").open("a", encoding="utf-8") as f:
    f.write("""
# Capacitor bridge, plugins and our own classes are called by name from JavaScript.
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.plugins.** { *; }
-keep class com.alsaide.erp.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-dontwarn org.apache.cordova.**
""")

# ---------- 5) Camera for barcode scanning (the WebView asks the user at first use) ----------
manifest = APP / "src" / "main" / "AndroidManifest.xml"
m = manifest.read_text(encoding="utf-8")
if "android.permission.CAMERA" not in m:
    m = m.replace("</manifest>", """    <uses-permission android:name="android.permission.CAMERA" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />
</manifest>""", 1)
    manifest.write_text(m, encoding="utf-8")

print("prepare-android: done (versionCode", run + ")")
