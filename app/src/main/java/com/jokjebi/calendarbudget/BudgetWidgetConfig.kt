package com.jokjebi.calendarbudget

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject

internal enum class WidgetPrivacyMode {
    SHOW_ALL,
    COUNT_ONLY,
    HIDE_ALL,
}

internal enum class WidgetThemeStyle {
    SOLID,
    TRANSLUCENT,
}

internal data class WidgetConfig(
    val privacyMode: WidgetPrivacyMode = WidgetPrivacyMode.SHOW_ALL,
    val themeStyle: WidgetThemeStyle = WidgetThemeStyle.SOLID,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("privacyMode", privacyMode.name)
        .put("themeStyle", themeStyle.name)

    companion object {
        fun fromJson(json: JSONObject): WidgetConfig = WidgetConfig(
            privacyMode = runCatching {
                WidgetPrivacyMode.valueOf(json.optString("privacyMode", WidgetPrivacyMode.SHOW_ALL.name))
            }.getOrDefault(WidgetPrivacyMode.SHOW_ALL),
            themeStyle = runCatching {
                WidgetThemeStyle.valueOf(json.optString("themeStyle", WidgetThemeStyle.SOLID.name))
            }.getOrDefault(WidgetThemeStyle.SOLID),
        )
    }
}

internal object WidgetConfigStore {
    private const val PREFS_NAME = "home_widget_config"
    private const val CONFIG_KEY = "config"

    private fun preferences(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @Synchronized
    fun load(context: Context): WidgetConfig = runCatching {
        val raw = preferences(context).getString(CONFIG_KEY, "{}") ?: "{}"
        WidgetConfig.fromJson(JSONObject(raw))
    }.getOrDefault(WidgetConfig())

    @Synchronized
    fun save(context: Context, config: WidgetConfig): Boolean =
        preferences(context).edit().putString(CONFIG_KEY, config.toJson().toString()).commit()
}

