package com.vianova.app

import org.junit.Assert.*
import org.junit.Test

class TravelTest {
    @Test fun search() {
        assertTrue(matches("Café en Bogotá", "bogota CAFE"))
        assertFalse(matches("Café", "Cali café"))
    }
    @Test fun coordinates() {
        assertFalse(validCoordinates(Double.NaN, 3.0))
        assertFalse(validCoordinates(0.0, 0.0))
        assertTrue(validCoordinates(2.93, -75.28))
    }
    @Test fun imageHosts() {
        assertEquals("$SITE/images/portada.webp", safeImage("/images/portada.webp"))
        assertNull(safeImage("https://res.cloudinary.com.fake.com/a"))
        assertNull(safeImage("//localhost/a"))
        assertNull(safeImage("http://images.unsplash.com/a"))
        assertNull(safeImage("/api/auth/me"))
    }
}
