package com.jokjebi.calendarbudget

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GeminiScreenshotImportTest {
    @Test
    fun acceptsLegacyAndNewAqApiKeyFormats() {
        assertTrue(GEMINI_API_KEY_REGEX.matches("AIzaSyAbCdEf0123456789_-xYz"))
        assertTrue(GEMINI_API_KEY_REGEX.matches("AQ.Ab8RN6ExampleKey_With-Dots.And+Chars/123="))
    }

    @Test
    fun rejectsWhitespaceAndControlCharacters() {
        assertFalse(GEMINI_API_KEY_REGEX.matches(""))
        assertFalse(GEMINI_API_KEY_REGEX.matches("AQ.Ab8RN6 with space"))
        assertFalse(GEMINI_API_KEY_REGEX.matches("AQ.Ab8RN6\nInjected: header"))
        assertFalse(GEMINI_API_KEY_REGEX.matches("키값한글포함"))
    }
}
