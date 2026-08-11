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
            case "listParams":
                return listParams(params);
            case "setParam":
                return setParam(params);
            case "selectPage":
                return selectPage(params);
            default:
                throw new IllegalArgumentException("Unknown device action: " + action);
        }
    }

    /**
     * Remote controls of the device's currently selected page, plus what other
     * pages exist. Reading a different page means selecting it first and
     * waiting for the value to arrive - the caller does that, because sleeping
     * here would block the callbacks being waited for.
     */
    private JsonElement listParams(JsonObject params) {
        int trackIndex = getTrackIndex(params);
        int deviceIndex = getDeviceIndex(params);
        CursorRemoteControlsPage page = getPage(trackIndex, deviceIndex);

        JsonObject result = new JsonObject();
        result.addProperty("trackIndex", trackIndex);
        result.addProperty("deviceIndex", deviceIndex);
        result.addProperty("pageName", page.getName().get());
        result.addProperty("pageCount", page.pageCount().get());
        result.addProperty("selectedPageIndex", page.selectedPageIndex().get());

        JsonArray pageNames = new JsonArray();
        for (String name : page.pageNames().get()) {
            pageNames.add(name);
        }
        result.add("pageNames", pageNames);

        JsonArray controls = new JsonArray();
        for (int i = 0; i < BitwigMCPExtension.PARAMS_PER_PAGE; i++) {
            RemoteControl control = page.getParameter(i);
            if (!control.exists().get()) {
                continue;   // pages are not always full
            }
            JsonObject obj = new JsonObject();
            obj.addProperty("index", i);
            obj.addProperty("name", control.name().get());
            obj.addProperty("value", control.value().get());
            obj.addProperty("displayedValue", control.displayedValue().get());
            controls.add(obj);
        }
        result.add("params", controls);
        return result;
    }

    /**
     * Write one remote control. Returns immediately with the value observed
     * *before* the write: the new value arrives about 20ms later (measured
     * 2026-08-11), so the caller reads back to confirm rather than trusting
     * this response.
     */
    private JsonElement setParam(JsonObject params) {
        int trackIndex = getTrackIndex(params);
        int deviceIndex = getDeviceIndex(params);
        int paramIndex = params.get("paramIndex").getAsInt();
        double value = params.get("value").getAsDouble();

        if (paramIndex < 0 || paramIndex >= BitwigMCPExtension.PARAMS_PER_PAGE) {
            throw new IllegalArgumentException("paramIndex must be 0-"
                    + (BitwigMCPExtension.PARAMS_PER_PAGE - 1) + ", got: " + paramIndex);
        }
        if (value < 0 || value > 1) {
            throw new IllegalArgumentException("value must be 0.0-1.0, got: " + value);
        }

        CursorRemoteControlsPage page = getPage(trackIndex, deviceIndex);
        RemoteControl control = page.getParameter(paramIndex);
        if (!control.exists().get()) {
            throw new IllegalArgumentException("No parameter at index " + paramIndex
                    + " on page " + page.getName().get() + " (page has fewer than "
                    + BitwigMCPExtension.PARAMS_PER_PAGE + " controls)");
        }

        JsonObject result = new JsonObject();
        result.addProperty("trackIndex", trackIndex);
        result.addProperty("deviceIndex", deviceIndex);
        result.addProperty("paramIndex", paramIndex);
        result.addProperty("name", control.name().get());
        result.addProperty("pageName", page.getName().get());
        result.addProperty("valueBefore", control.value().get());
        result.addProperty("requested", value);

        control.value().setImmediately(value);
        return result;
    }

    /**
     * Move the device's selected parameter page. This is visible in Bitwig -
     * the user sees the device's page change - so callers that switch to read
     * should switch back.
     */
    private JsonElement selectPage(JsonObject params) {
        int trackIndex = getTrackIndex(params);
        int deviceIndex = getDeviceIndex(params);
        int pageIndex = params.get("pageIndex").getAsInt();

        CursorRemoteControlsPage page = getPage(trackIndex, deviceIndex);
        int pageCount = page.pageCount().get();
        if (pageIndex < 0 || pageIndex >= pageCount) {
            throw new IllegalArgumentException("pageIndex must be 0-" + (pageCount - 1)
                    + " for this device, got: " + pageIndex);
        }

        JsonObject result = new JsonObject();
        result.addProperty("trackIndex", trackIndex);
        result.addProperty("deviceIndex", deviceIndex);
        result.addProperty("pageIndexBefore", page.selectedPageIndex().get());
        result.addProperty("requestedPageIndex", pageIndex);
        result.addProperty("pageCount", pageCount);

        page.selectedPageIndex().set(pageIndex);
        return result;
    }

    /**
     * Page for a track/device, or a specific error saying why there is none.
     * Never returns null - "no parameters" and "beyond the configured limit"
     * are different answers and must not look the same to a caller.
     */
    private CursorRemoteControlsPage getPage(int trackIndex, int deviceIndex) {
        CursorRemoteControlsPage page = extension.getDevicePage(trackIndex, deviceIndex);
        if (page != null) {
            return page;
        }
        int limit = extension.getParamDeviceLimit();
        if (deviceIndex >= limit) {
            throw new IllegalArgumentException("Device index " + deviceIndex
                    + " has no parameter page: only the first " + limit
                    + " devices of a track do. Raise bitwig.paramDevices in the"
                    + " config file and reload the extension to reach it.");
        }
        throw new IllegalArgumentException("No parameter page for track " + trackIndex
                + ", device " + deviceIndex);
    }

    private int getDeviceIndex(JsonObject params) {
        if (!params.has("deviceIndex")) {
            throw new IllegalArgumentException("Missing 'deviceIndex' parameter");
        }
        return params.get("deviceIndex").getAsInt();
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

        // What the device contains. There is no class or ID in the API - name()
        // is whatever the user or the preset called it - so these flags are the
        // only reliable answer to "what kind of device is this".
        obj.addProperty("hasDrumPads", device.hasDrumPads().get());
        obj.addProperty("hasLayers", device.hasLayers().get());
        obj.addProperty("hasSlots", device.hasSlots().get());
        obj.addProperty("isNested", device.isNested().get());

        String[] slotNames = device.slotNames().get();
        if (slotNames != null && slotNames.length > 0) {
            JsonArray slots = new JsonArray();
            for (String slotName : slotNames) {
                slots.add(slotName);
            }
            obj.add("slotNames", slots);
        }

        return obj;
    }
}
