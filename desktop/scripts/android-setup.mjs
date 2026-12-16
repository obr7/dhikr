// Prepares the Android project that `tauri android init` generates (in CI):
// - signs release builds with the keystore from the GitHub secrets
// - shows the app name ذِكر on the phone
// - allows vibration on each tap
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const android = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "gen", "android");
const edit = (file, fn) => {
  const p = join(android, file);
  const before = readFileSync(p, "utf8");
  const after = fn(before);
  if (after === before) throw new Error("Nothing changed in " + file);
  writeFileSync(p, after);
};

// 1. Signing: keystore.properties + a release signing config in app/build.gradle.kts
const { ANDROID_KEY_PASSWORD: pass } = process.env;
if (!pass || !existsSync(join(android, "app", "dhikr.jks"))) throw new Error("Keystore or password missing");
writeFileSync(join(android, "keystore.properties"),
  `storeFile=dhikr.jks\nstorePassword=${pass}\nkeyAlias=dhikr\nkeyPassword=${pass}\n`);

edit("app/build.gradle.kts", (s) => {
  if (!s.includes("import java.io.FileInputStream")) s = "import java.io.FileInputStream\n" + s;
  s = s.replace(/(\n\s*)buildTypes\s*\{/, `$1signingConfigs {
        create("release") {
            val props = Properties()
            props.load(FileInputStream(rootProject.file("keystore.properties")))
            storeFile = file(props["storeFile"] as String)
            storePassword = props["storePassword"] as String
            keyAlias = props["keyAlias"] as String
            keyPassword = props["keyPassword"] as String
        }
    }$1buildTypes {`);
  return s.replace(/getByName\("release"\)\s*\{/, `getByName("release") {\n            signingConfig = signingConfigs.getByName("release")`);
});

// 2. App name on the phone
edit("app/src/main/res/values/strings.xml", (s) =>
  s.replace(/<string name="app_name">[^<]*<\/string>/, '<string name="app_name">ذِكر</string>'));

// 3. Vibration
edit("app/src/main/AndroidManifest.xml", (s) =>
  s.includes("android.permission.VIBRATE") ? s + " " :
  s.replace(/<manifest([^>]*)>/, '<manifest$1>\n    <uses-permission android:name="android.permission.VIBRATE" />'));

console.log("Android project ready (signing, name, vibration)");
