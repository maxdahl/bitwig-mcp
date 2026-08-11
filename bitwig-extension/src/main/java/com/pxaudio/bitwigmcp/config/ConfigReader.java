package com.pxaudio.bitwigmcp.config;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.io.File;
import java.io.FileReader;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Reads shared configuration file for Bitwig MCP.
 * Config file location:
 * - Linux: ~/.config/bitwig-mcp/config.json
 * - macOS: ~/Library/Application Support/bitwig-mcp/config.json
 * - Windows: %APPDATA%\bitwig-mcp\config.json
 */
public class ConfigReader {
    private static final Gson gson = new Gson();

    // Defaults
    private int port = 8181;
    private int tracks = 128;
    private int sends = 8;
    private int scenes = 128;
    private int gridResolution = 16;          // 1/16th notes
    private int cursorClipLengthBeats = 128;  // 32 bars × 4 beats
    private int clipKeys = 128;
    private int devices = 16;                 // Device chain bank size per track

    // Per-event console logging. Off by default: the slot observers report the
    // state of every slot in the bank when they first flush, which at the
    // default 128 tracks x 128 scenes is 16384 lines before anything has
    // happened - enough to push real output out of Bitwig's console scrollback.
    private boolean debugLogging = false;

    // How many devices per track get a remote controls page. Every page is 8
    // parameter objects created during init(), so this multiplies:
    // tracks x paramDevices x 8. Measured 2026-08-11 - 128 pages cost 15ms of
    // a 70ms init loop, so 4 devices per track is roughly 60ms.
    // Devices past this limit are still listed; asking for their parameters
    // fails with an error naming this setting, rather than reporting none.
    private int paramDevices = 4;

    // Calculated values
    private double stepSize;
    private int clipSteps;

    public ConfigReader() {
        // Calculate defaults first
        stepSize = 4.0 / gridResolution;
        clipSteps = (int) (cursorClipLengthBeats * (gridResolution / 4.0));
        // Then try to load from file
        load();
    }

    private void load() {
        File configFile = getConfigFile();
        if (!configFile.exists()) {
            System.out.println("[BitwigMCP] No config file found at " + configFile.getPath() + ", using defaults");
            return;
        }

        try (FileReader reader = new FileReader(configFile)) {
            JsonObject root = gson.fromJson(reader, JsonObject.class);
            if (root == null) {
                System.err.println("[BitwigMCP] Config file is empty, using defaults");
                return;
            }

            // Read global gridResolution (applies to both DAWs)
            if (root.has("gridResolution")) gridResolution = root.get("gridResolution").getAsInt();

            // Read from bitwig section
            if (root.has("bitwig")) {
                JsonObject bitwig = root.getAsJsonObject("bitwig");
                if (bitwig.has("port")) port = bitwig.get("port").getAsInt();
                if (bitwig.has("cursorClipLengthBeats")) cursorClipLengthBeats = bitwig.get("cursorClipLengthBeats").getAsInt();
                if (bitwig.has("scenes")) scenes = bitwig.get("scenes").getAsInt();
                if (bitwig.has("devices")) devices = bitwig.get("devices").getAsInt();
                if (bitwig.has("debugLogging")) debugLogging = bitwig.get("debugLogging").getAsBoolean();
                if (bitwig.has("paramDevices")) paramDevices = bitwig.get("paramDevices").getAsInt();
            }

            // Calculate derived values
            stepSize = 4.0 / gridResolution;
            clipSteps = (int) (cursorClipLengthBeats * (gridResolution / 4.0));

            System.out.println("[BitwigMCP] Config loaded: port=" + port +
                ", gridResolution=" + gridResolution + ", stepSize=" + stepSize +
                ", cursorClipLengthBeats=" + cursorClipLengthBeats + ", clipSteps=" + clipSteps +
                ", scenes=" + scenes + ", debugLogging=" + debugLogging + ", paramDevices=" + paramDevices);

        } catch (Exception e) {
            System.err.println("[BitwigMCP] Failed to read config: " + e.getMessage() + ", using defaults");
        }
    }

    private File getConfigFile() {
        String os = System.getProperty("os.name").toLowerCase();
        Path configPath;

        if (os.contains("win")) {
            String appData = System.getenv("APPDATA");
            if (appData == null) {
                appData = System.getProperty("user.home");
            }
            configPath = Paths.get(appData, "bitwig-mcp", "config.json");
        } else if (os.contains("mac")) {
            configPath = Paths.get(System.getProperty("user.home"),
                "Library", "Application Support", "bitwig-mcp", "config.json");
        } else {
            // Linux and others
            configPath = Paths.get(System.getProperty("user.home"),
                ".config", "bitwig-mcp", "config.json");
        }

        return configPath.toFile();
    }

    // Getters
    public int getPort() { return port; }
    public int getTracks() { return tracks; }
    public int getSends() { return sends; }
    public int getScenes() { return scenes; }
    public int getGridResolution() { return gridResolution; }
    public int getCursorClipLengthBeats() { return cursorClipLengthBeats; }
    public double getStepSize() { return stepSize; }
    public int getClipSteps() { return clipSteps; }
    public int getClipKeys() { return clipKeys; }
    public int getDevices() { return devices; }
    public boolean isDebugLogging() { return debugLogging; }
    public int getParamDevices() { return paramDevices; }
}
