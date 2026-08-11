package com.pxaudio.bitwigmcp.handlers;

import com.bitwig.extension.controller.api.*;
import com.google.gson.*;

import com.pxaudio.bitwigmcp.BitwigMCPExtension;

/**
 * Handles device chain operations: list devices on a track.
 */
public class DeviceHandler {
    private final BitwigMCPExtension extension;
    private final ControllerHost host;

    public DeviceHandler(BitwigMCPExtension extension, ControllerHost host) {
        this.extension = extension;
        this.host = host;
    }

    public JsonElement handle(String action, JsonObject params) {
        switch (action) {
            case "list":
                return listDevices(params);
            default:
                throw new IllegalArgumentException("Unknown device action: " + action);
        }
    }

    private JsonElement listDevices(JsonObject params) {
        int trackIndex = getTrackIndex(params);

        Track track = extension.getTrackBank().getItemAt(trackIndex);
        if (!track.exists().get()) {
            throw new IllegalArgumentException("Track does not exist at index: " + trackIndex);
        }

        DeviceBank deviceBank = extension.getDeviceBank(trackIndex);
        if (deviceBank == null) {
            throw new IllegalArgumentException("No device bank for track index: " + trackIndex);
        }

        JsonArray devices = new JsonArray();
        for (int i = 0; i < deviceBank.getSizeOfBank(); i++) {
            Device device = deviceBank.getItemAt(i);
            if (device.exists().get()) {
                devices.add(deviceToJson(device, i));
            }
        }

        JsonObject result = new JsonObject();
        result.addProperty("trackIndex", trackIndex);
        result.add("devices", devices);
        result.addProperty("count", devices.size());
        return result;
    }

    private int getTrackIndex(JsonObject params) {
        if (!params.has("trackIndex")) {
            throw new IllegalArgumentException("Missing 'trackIndex' parameter");
        }
        return params.get("trackIndex").getAsInt();
    }

    private JsonObject deviceToJson(Device device, int index) {
        JsonObject obj = new JsonObject();
        obj.addProperty("index", index);
        obj.addProperty("name", device.name().get());
        obj.addProperty("isEnabled", device.isEnabled().get());
        obj.addProperty("isPlugin", device.isPlugin().get());
        obj.addProperty("deviceType", device.deviceType().get());

        String presetName = device.presetName().get();
        if (presetName != null && !presetName.isEmpty()) {
            obj.addProperty("presetName", presetName);
        }

        return obj;
    }
}
