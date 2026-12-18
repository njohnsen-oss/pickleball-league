package com.njohnsen.pickleballers

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveCoreTest {
    @Serializable
    data class Expect(
        val scoreA: Int, val scoreB: Int, val servingSide: String, val server: String,
        val serverNumber: Int? = null, val over: Boolean, val winner: String? = null,
        val call: String, val gamePoint: Boolean, val rallies: Int, val elapsedSec: Int,
    )

    @Serializable
    data class Vector(val setup: LiveSetup, val events: List<LiveEvent>, val expect: Expect)

    /** 150 games recorded from js/live-score.js (made-up players). */
    @Test
    fun engineMatchesTheWebApp() {
        val text = javaClass.classLoader!!.getResource("engine-vectors.json")!!.readText()
        val vectors = LeagueJson.decodeFromString(ListSerializer(Vector.serializer()), text)
        assertEquals(150, vectors.size)
        vectors.forEachIndexed { i, v ->
            val s = LiveEngine.replay(v.setup, v.events)
            val e = v.expect
            assertEquals("game $i scoreA", e.scoreA, s.scoreA)
            assertEquals("game $i scoreB", e.scoreB, s.scoreB)
            assertEquals("game $i servingSide", e.servingSide, s.servingSide.name)
            assertEquals("game $i server", e.server, s.server)
            assertEquals("game $i serverNumber", e.serverNumber, s.serverNumber)
            assertEquals("game $i over", e.over, s.over)
            assertEquals("game $i winner", e.winner, s.winner?.name)
            assertEquals("game $i call", e.call, s.call)
            assertEquals("game $i gamePoint", e.gamePoint, s.gamePoint)
            assertEquals("game $i rallies", e.rallies, s.rallies)
            assertEquals("game $i elapsedSec", e.elapsedSec, s.elapsedSec)
        }
    }

    @Test
    fun decodesWhatTheBackendSends() {
        val json = """
            {"live":{"requestId":"r1","setup":{"format":"Doubles","sideA":["Alex Rivera","Sam Lee"],"sideB":["Jordan Blake","Riley Chen"],
            "firstServingSide":"A","target":11,"startedAt":1764500000000,"colors":{"A":"#C8FF2E","B":"#2EE6FF"},
            "teams":{"A":{"id":"t1","name":"Dink Dynasty"},"B":null},"oddsA":0.61,"bracket":{"id":"b1","match":"m1"}},
            "events":[{"result":"Point","at":1764500003000,"id":"abc"},{"result":"Fault","at":1764500009000,"by":"watch"}],
            "saved":null},"updatedAt":"2026-11-30T16:00:00.000Z","version":"1764500009000-42"}
        """.trimIndent()
        val rec = LeagueJson.decodeFromString(LiveRecord.serializer(), json)
        val live = rec.live!!
        assertEquals("Dink Dynasty", live.setup.label(Side.A))
        assertEquals("Jordan & Riley", live.setup.label(Side.B))
        assertEquals("#2EE6FF", live.setup.colorHex(Side.B))
        assertEquals("0-1-1", LiveEngine.replay(live.setup, live.events).call)
        assertNull(LeagueJson.decodeFromString(LiveRecord.serializer(), """{"live":null,"updatedAt":null,"version":"none"}""").live)

        val rows = LeagueJson.decodeFromString(ListSerializer(LeaderboardRow.serializer()),
            """[{"PlayerId":"p2","Name":"Alex Rivera","Elo":1184,"Wins":14,"Losses":6,"IsProvisional":false},{"Name":"Sam","Elo":1000,"IsProvisional":true}]""")
        assertEquals("Alex R.", rows[0].shortName)
        assertEquals(1184.0, rows[0].rating, 0.0)
        assertEquals("Sam", rows[1].shortName)
        assertTrue(rows[1].provisional)
    }

    @Test
    fun rallyChange() {
        val setup = LiveSetup(format = "Doubles", sideA = listOf("A1", "A2"), sideB = listOf("B1", "B2"), firstServingSide = "A", target = 11, startedAt = 0.0)
        val events = mutableListOf<LiveEvent>()
        fun add(r: String): RallyChange {
            val before = LiveEngine.replay(setup, events)
            events.add(LiveEvent(r, events.size * 1000.0))
            return RallyChange.between(before, LiveEngine.replay(setup, events))
        }
        assertEquals(RallyChange.POINT, add("Point"))
        assertEquals(RallyChange.SIDE_OUT, add("Fault")) // 0-0-2 start: a fault is a side out
        assertEquals(RallyChange.SECOND_SERVER, add("Fault"))
        assertEquals(RallyChange.SIDE_OUT, add("Fault"))
        repeat(9) { add("Point") }
        assertEquals("10-0-1", LiveEngine.replay(setup, events).call)
        assertTrue(LiveEngine.replay(setup, events).gamePoint)
        assertEquals(RallyChange.GAME_OVER, add("Point"))
    }

    @Test
    fun practiceGame() {
        val game = DemoGame.newGame(now = 0.0)
        assertTrue(DemoGame.isPractice(game))
        assertFalse(DemoGame.isPractice(null))
        assertEquals("Alex & Sam", game.setup.label(Side.A))
        assertEquals("0-0-2", LiveEngine.replay(game.setup, game.events).call)

        fun play(taps: String) = LiveEngine.replay(game.setup, DemoGame.events(taps, 0.0))
        assertEquals("6-7-1", play("PPFPFFPPPFFPPFPFPPFFPP").call)
        assertEquals("Jordan Blake", play("PPFPFFPPPFFPPFPFPPFFPP").server)
        assertTrue(play("PPFPFFPPPFFPPFPFPPFFPPFFPPP").gamePoint)
        val finished = play("PPFPFFPPPFFPPFPFPPFFPPFFPPPP")
        assertTrue(finished.over)
        assertEquals(Side.A, finished.winner)

        val played = game.copy(events = DemoGame.events("PPFPFFPPPFFPPFPFPPFFPPFFPPPP", 0.0))
        val next = DemoGame.rematch(played, 5000.0)
        assertEquals(game.setup.sideB, next.setup.sideA)
        assertEquals("#2EE6FF", next.setup.colors?.a)
        assertEquals("A", next.setup.firstServingSide) // the losers, now side A, serve first
        assertTrue(next.events.isEmpty())
        assertNotEquals(game.requestId, next.requestId)
        assertEquals("Jordan Blake", LiveEngine.replay(next.setup, emptyList()).server)
        assertEquals("0-0", LiveEngine.replay(DemoGame.newGame("Singles", 0.0).setup, emptyList()).call)
    }
}
