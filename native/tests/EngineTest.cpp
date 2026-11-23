#include "check.h"

#include <ssb/Engine.h>
#include <ssb/ModelJson.h>

#include <cmath>
#include <map>
#include <set>
#include <thread>

// The engine without a host: generated samples in, rendered audio out, measured.

namespace
{
constexpr double rate = 48000;
constexpr int block = 256;

ssb::SamplePtr sine (double hz, double seconds, int channels = 1, double sampleRate = rate)
{
    auto s = std::make_shared<ssb::Sample>();
    s->rate = sampleRate;
    const auto n = (size_t) (seconds * sampleRate);
    s->channels.assign ((size_t) channels, std::vector<float> (n));
    for (auto& ch : s->channels)
        for (size_t i = 0; i < n; ++i)
            ch[i] = (float) std::sin (2 * ssb::dsp::pi * hz * (double) i / sampleRate);
    return s;
}

struct Rig
{
    ssb::Engine engine;
    std::map<std::string, std::shared_ptr<ssb::Sound>> sounds;
    std::map<std::string, ssb::SamplePtr> samples;
    juce::var meta { new juce::DynamicObject() };

    Rig() { engine.prepare (rate, block); }

    ssb::Sound& add (const std::string& id, ssb::SamplePtr sample, std::function<void (ssb::Settings&)> tweak = {})
    {
        auto s = std::make_shared<ssb::Sound>();
        s->id = id;
        s->audioId = id + ".wav";
        s->sample = sample;
        s->s.repeat = 0;   // loop, unless a test says otherwise
        if (tweak) tweak (s->s);
        sounds[id] = s;
        return *s;
    }

    void set (const char* key, const juce::var& v) { meta.getDynamicObject()->setProperty (key, v); }

    void commit()
    {
        engine.setPerformance (ssb::buildPerformance (meta, sounds));
        std::vector<float> l (block), r (block);
        engine.process (l.data(), r.data(), 1, nullptr, 0);   // adopt it
    }

    std::vector<float> left, right;

    /** Render `seconds`, with MIDI `events` ({sample offset, status, d1, d2}) at their times. */
    ssb::HostClock host;   // what the "DAW" reports

    void render (double seconds, std::vector<ssb::MidiEvent> events = {})
    {
        const auto total = (int) (seconds * rate);
        left.assign ((size_t) total, 0);
        right.assign ((size_t) total, 0);
        for (int done = 0; done < total; done += block)
        {
            const int n = std::min (block, total - done);
            std::vector<ssb::MidiEvent> here;
            for (const auto& e : events)
                if (e.offset >= done && e.offset < done + n)
                    here.push_back ({ e.offset - done, e.status, e.data1, e.data2 });
            engine.process (left.data() + done, right.data() + done, n, here.data(), (int) here.size(), host);
            if (host.ppq >= 0 && host.playing) host.ppq += n / rate * host.bpm / 60.0;
        }
        engine.collectGarbage();
    }

    double rms (double from, double to) const
    {
        double sum = 0;
        size_t n = 0;
        for (auto i = (size_t) (from * rate); i < (size_t) (to * rate) && i < left.size(); ++i, ++n)
            sum += (double) left[i] * left[i];
        return n ? std::sqrt (sum / (double) n) : 0.0;
    }

    /** Frequency from rising zero crossings of the left channel. */
    double hz (double from, double to) const
    {
        int crossings = 0;
        double first = -1, last = -1;
        for (auto i = (size_t) (from * rate) + 1; i < (size_t) (to * rate) && i < left.size(); ++i)
            if (left[i - 1] <= 0 && left[i] > 0)
            {
                const double t = (double) i / rate;
                if (first < 0) first = t;
                last = t;
                ++crossings;
            }
        return crossings > 1 ? (crossings - 1) / (last - first) : 0.0;
    }

    /** The strongest frequency within `cents` of `around`, for a note among others in the left channel. */
    double peakHz (double from, double to, double around, double cents = 30) const
    {
        const auto start = (size_t) (from * rate);
        const auto n = std::min ((size_t) (to * rate), left.size()) - start;
        double best = 0, bestHz = 0;
        for (double c = -cents; c <= cents; c += 0.25)
        {
            const double hzNow = around * std::pow (2.0, c / 1200.0);
            double re = 0, im = 0;
            for (size_t i = 0; i < n; ++i)
            {
                const double w = 0.5 - 0.5 * std::cos (2 * ssb::dsp::pi * (double) i / (double) n);
                const double a = 2 * ssb::dsp::pi * hzNow * (double) i / rate;
                re += w * left[start + i] * std::cos (a);
                im += w * left[start + i] * std::sin (a);
            }
            const double mag = re * re + im * im;
            if (mag > best) { best = mag; bestHz = hzNow; }
        }
        return bestHz;
    }

    /** ...and how far that is from `around`, in cents. */
    double peakCents (double from, double to, double around) const
    {
        return 1200.0 * std::log2 (peakHz (from, to, around) / around);
    }

    void press (const std::string& id, float velocity = 1)
    {
        engine.post (ssb::Command::make (ssb::Command::Type::press, id, velocity));
    }
};

/** A constant signal: every grain of it is a copy of its window. */
ssb::SamplePtr dc (float value, double seconds)
{
    auto s = std::make_shared<ssb::Sample>();
    s->rate = rate;
    s->channels.assign (1, std::vector<float> ((size_t) (seconds * rate), value));
    return s;
}

/** Granulator II's cloud as it starts (nothing random), GRAIN at `hz`: each grain lasts 1 / hz, two overlap. */
void cloud (ssb::Settings& s, float hz)
{
    s.grain = true;
    s.grainFreq = hz;
}

/** How exactly `x` repeats every `period` seconds between `from` and `to`: 1 = perfectly, 0 = not at all. */
double periodicity (const std::vector<float>& x, double from, double to, double period)
{
    const auto a = (size_t) (from * rate), b = std::min (x.size(), (size_t) (to * rate));
    const double lag = period * rate;
    double num = 0, den = 0;
    for (size_t i = a; i < b; ++i)
    {
        const double p = (double) i - lag;
        const auto j = (size_t) p;
        if (p < 0 || j + 1 >= x.size()) continue;
        const double y = x[j] + (x[j + 1] - x[j]) * (p - (double) j);   // the signal one period ago
        num += x[i] * y;
        den += x[i] * x[i];
    }
    return den > 0 ? num / den : 0.0;
}

ssb::MidiEvent on (double t, int note, int vel = 100) { return { (int) (t * rate), 0x90, (uint8_t) note, (uint8_t) vel }; }
ssb::MidiEvent off (double t, int note) { return { (int) (t * rate), 0x80, (uint8_t) note, 0 }; }
} // namespace

TEST ("engine: a pad plays its sample at pitch, and PITCH shifts it")
{
    Rig rig;
    rig.add ("a", sine (440, 2));
    rig.add ("b", sine (440, 2), [] (auto& s) { s.pitch = 12; });
    rig.commit();
    rig.press ("a");
    rig.render (0.5);
    CHECK (rig.rms (0.1, 0.4) > 0.1);
    CHECK_NEAR (rig.hz (0.1, 0.4), 440.0, 2.0);

    Rig rig2;
    rig2.add ("b", sine (440, 2), [] (auto& s) { s.pitch = 12; });
    rig2.commit();
    rig2.press ("b");
    rig2.render (0.5);
    CHECK_NEAR (rig2.hz (0.1, 0.4), 880.0, 4.0);
}

TEST ("engine: a sample at another rate plays at its own pitch")
{
    Rig rig;
    rig.add ("a", sine (440, 2, 1, 44100));
    rig.commit();
    rig.press ("a");
    rig.render (0.5);
    CHECK_NEAR (rig.hz (0.1, 0.4), 440.0, 2.0);
}

TEST ("engine: a one-cycle loop wraps seamlessly: past its last frame it reads its first")
{
    // an AKWF wave: one cycle in 600 frames, at the rate that makes it C2, looped (a cosine: full scale at the seam)
    auto s = std::make_shared<ssb::Sample>();
    s->rate = 39244;
    s->channels.assign (1, std::vector<float> (600));
    for (size_t i = 0; i < 600; ++i)
        s->channels[0][i] = (float) std::cos (2 * ssb::dsp::pi * (double) i / 600.0);
    Rig rig;
    rig.add ("a", s);
    rig.commit();
    rig.press ("a");
    rig.render (0.5);
    double peak = 0, step = 0;
    for (auto i = (size_t) (0.1 * rate); i < (size_t) (0.4 * rate); ++i)
    {
        peak = std::max (peak, (double) std::abs (rig.left[i]));
        step = std::max (step, (double) std::abs (rig.left[i] - rig.left[i - 1]));
    }
    // a 65 Hz cosine moves at most 2π·65/48000 of its peak per frame; a silent frame at the seam would jump ~all of it
    CHECK (peak > 0.1);
    CHECK (step < 0.02 * peak);
    CHECK_NEAR (rig.hz (0.1, 0.4), 39244.0 / 600.0, 0.5);
}

namespace
{
/** A wavetable like an AKWF category's: `cycles` of 600 frames at the rate that makes each C2, cycle k a sine of k + 1
 *  harmonics' worth of level: cycle k is sin × (k + 1) / cycles, so the level says which cycle plays. */
ssb::SamplePtr table (int cycles)
{
    auto s = std::make_shared<ssb::Sample>();
    s->rate = 39244;
    s->channels.assign (1, std::vector<float> ((size_t) cycles * 600));
    for (int k = 0; k < cycles; ++k)
        for (size_t i = 0; i < 600; ++i)
            s->channels[0][(size_t) k * 600 + i] = (float) ((k + 1.0) / cycles * std::sin (2 * ssb::dsp::pi * (double) i / 600.0));
    return s;
}

double tableRms (std::function<void (ssb::Settings&)> tweak, double seconds = 0.4)
{
    Rig rig;
    rig.add ("t", table (4), [&] (auto& s) { s.wtSize = 600; tweak (s); });
    rig.commit();
    rig.press ("t");
    rig.render (seconds);
    return rig.rms (0.1, seconds);
}
} // namespace

TEST ("engine: a wavetable plays one cycle as a single-cycle wave would, at the same pitch")
{
    Rig rig;
    rig.add ("t", table (4), [] (auto& s) { s.wtSize = 600; s.wt = 2; });
    rig.commit();
    rig.press ("t");
    rig.render (0.5);
    CHECK_NEAR (rig.hz (0.1, 0.4), 39244.0 / 600.0, 0.5);
    // cycle 2 of 4: a sine at 3/4 of full scale
    const double full = tableRms ([] (auto& s) { s.wt = 3; });
    CHECK_NEAR (rig.rms (0.1, 0.4), 0.75 * full, 0.01);
    // and without wtSize the same audio is a sample: all four cycles in turn
    Rig plain;
    plain.add ("t", table (4));
    plain.commit();
    plain.press ("t");
    plain.render (0.5);
    CHECK_NEAR (plain.hz (0.1, 0.4), 39244.0 / 600.0, 0.5);   // (each cycle is still a sine at that rate)
    CHECK_NEAR (plain.rms (0.1, 0.4), std::sqrt ((1 + 4 + 9 + 16) / 64.0) * full, 0.01);
}

TEST ("engine: BLEND fades a wavetable's cycle into the next, and the last cycle's next is the first")
{
    // levels as shares of the last cycle's (full scale), whatever the master level
    const double r2 = tableRms ([] (auto& s) { s.wt = 3; });
    CHECK_NEAR (tableRms ([] (auto& s) { s.wt = 1; s.wtBlend = 0; }), 0.50 * r2, 0.01);
    CHECK_NEAR (tableRms ([] (auto& s) { s.wt = 1; s.wtBlend = 0.5f; }), 0.625 * r2, 0.01);
    CHECK_NEAR (tableRms ([] (auto& s) { s.wt = 1; s.wtBlend = 0.98f; }), (0.02 * 0.5 + 0.98 * 0.75) * r2, 0.01);
    CHECK_NEAR (tableRms ([] (auto& s) { s.wt = 1; s.wtBlend = 1; }), 0.75 * r2, 0.01);
    // the last cycle (full scale) blending into the first (a quarter)
    CHECK_NEAR (tableRms ([] (auto& s) { s.wt = 3; s.wtBlend = 0.5f; }), 0.625 * r2, 0.01);
    // WT past the end wraps round
    CHECK_NEAR (tableRms ([] (auto& s) { s.wt = 5; }), 0.50 * r2, 0.01);
}

TEST ("engine: WT POS in the matrix moves through the table, a share of it per unit; WT BLEND adds to the blend")
{
    // +0.25 of a 4-cycle table is one cycle on: cycle 0 plays as cycle 1
    const double r2 = tableRms ([] (auto& s) { s.wt = 3; });
    CHECK_NEAR (tableRms ([] (auto& s) { s.wt = 0; s.mod.routes.push_back ({ ssb::ModSource::velocity, ssb::ModDest::wtPos, 0.25f }); }), 0.50 * r2, 0.01);
    // WT BLEND in the matrix adds to the knob, held to 0..1: 0.3 + 0.5 blends cycle 1 80 % into cycle 2
    CHECK_NEAR (tableRms ([] (auto& s) { s.wt = 1; s.wtBlend = 0.3f; s.mod.routes.push_back ({ ssb::ModSource::velocity, ssb::ModDest::wtBlend, 0.5f }); }), (0.2 * 0.5 + 0.8 * 0.75) * r2, 0.01);
    CHECK_NEAR (tableRms ([] (auto& s) { s.wt = 1; s.wtBlend = 0.8f; s.mod.routes.push_back ({ ssb::ModSource::velocity, ssb::ModDest::wtBlend, 0.9f }); }), 0.75 * r2, 0.01);
}

TEST ("engine: played as grains, a wavetable is the wave WT and BLEND pick, repeated as a single-cycle wave's buffer")
{
    auto t = table (4);
    auto json = juce::JSON::parse (R"({"id": "g", "audioId": "t.wav", "s": {"wtSize": 600, "wt": 2, "wtBlend": 0.5, "grain": true}})");
    auto sound = ssb::soundFromJson (json, [&] (const std::string&) { return t; });
    const auto& smp = *sound->sample;
    // a quarter second of it (16 cycles at 39,244 Hz), each cycle half of cycle 2 and half of cycle 3
    CHECK_NEAR ((double) smp.frames(), 16 * 600.0, 0.5);
    double worst = 0;
    for (size_t i = 0; i < smp.frames(); ++i)
    {
        const auto k = i % 600;
        const double want = 0.5 * t->channels[0][2 * 600 + k] + 0.5 * t->channels[0][3 * 600 + k];
        worst = std::max (worst, std::abs (smp.channels[0][i] - want));
    }
    CHECK (worst < 1e-6);
    // played as a table, the sound keeps the whole table
    auto plain = ssb::soundFromJson (juce::JSON::parse (R"({"id": "p", "audioId": "t.wav", "s": {"wtSize": 600, "wt": 2}})"), [&] (const std::string&) { return t; });
    CHECK (plain->sample == t);
}

TEST ("engine: an audition plays out of the engine (the plugin's output), fades, and stops when told")
{
    Rig rig;
    rig.commit();
    rig.engine.preview (sine (440, 0.25), 1, 0.3);
    rig.render (0.6);
    CHECK (rig.rms (0.05, 0.25) > 0.1);
    CHECK_NEAR (rig.hz (0.05, 0.25), 440.0, 3.0);
    CHECK (rig.rms (0.5, 0.6) < 1e-6);   // over after its seconds and the fade
    // a stop fades it within 50 ms
    rig.engine.preview (sine (440, 0.25), 1, 5);
    rig.render (0.2);
    rig.engine.stopPreview();
    rig.render (0.2);
    CHECK (rig.rms (0.1, 0.2) < 1e-6);
}

TEST ("engine: attack ramps linearly, release fades to silence")
{
    Rig rig;
    rig.add ("a", sine (100, 3), [] (auto& s) { s.attack = 0.2f; s.release = 0.1f; s.mode = ssb::TriggerMode::hold; });
    rig.commit();
    rig.press ("a");
    rig.render (0.1);
    const double halfway = rig.rms (0.08, 0.1);
    rig.render (0.3);
    const double full = rig.rms (0.1, 0.3);
    CHECK (halfway > 0.25 * full && halfway < 0.65 * full);
    rig.engine.post (ssb::Command::make (ssb::Command::Type::release, "a"));
    rig.render (0.3);
    CHECK (rig.rms (0.15, 0.3) < 1e-4);
    CHECK (rig.engine.activeVoices() == 0);
}

TEST ("engine: REPEAT 2 plays the clip twice and stops")
{
    Rig rig;
    rig.add ("a", sine (200, 0.25), [] (auto& s) { s.repeat = 2; s.release = 0.01f; });
    rig.commit();
    rig.press ("a");
    rig.render (0.7);
    CHECK (rig.rms (0.05, 0.45) > 0.1);
    CHECK (rig.rms (0.52, 0.7) < 1e-4);
}

/** A sample in parts of `seconds` each, a sine of its own frequency in each (whole cycles: no clicks between them). */
ssb::SamplePtr parts (std::initializer_list<double> hzs, double seconds)
{
    auto s = std::make_shared<ssb::Sample>();
    s->rate = rate;
    const auto n = (size_t) (seconds * rate);
    s->channels.assign (1, {});
    for (const double hz : hzs)
        for (size_t i = 0; i < n; ++i)
            s->channels[0].push_back ((float) std::sin (2 * ssb::dsp::pi * hz * (double) i / rate));
    return s;
}

TEST ("engine: loop markers -- START into the loop, REPEAT passes round it, then the tail to END")
{
    Rig rig;
    rig.add ("a", parts ({ 200, 400, 800 }, 0.1), [] (auto& s) { s.repeat = 3; s.release = 0.005f; s.loopStart = 1 / 3.0f; s.loopEnd = 2 / 3.0f; });
    rig.commit();
    rig.press ("a");
    rig.render (0.7);
    CHECK_NEAR (rig.hz (0.01, 0.09), 200.0, 4.0);
    CHECK_NEAR (rig.hz (0.11, 0.39), 400.0, 4.0);   // three passes of the loop
    CHECK_NEAR (rig.hz (0.41, 0.49), 800.0, 8.0);   // the tail
    CHECK (rig.rms (0.52, 0.7) < 1e-4);
}

TEST ("engine: loop markers -- held (REPEAT ∞), it goes round the loop; released, it plays the tail and stops at END")
{
    Rig rig;
    rig.add ("a", parts ({ 200, 400, 800 }, 0.1), [] (auto& s) {
        s.repeat = 0; s.release = 2.0f; s.mode = ssb::TriggerMode::hold; s.loopStart = 1 / 3.0f; s.loopEnd = 2 / 3.0f;
    });
    rig.commit();
    rig.press ("a");
    rig.render (0.55);
    CHECK_NEAR (rig.hz (0.11, 0.54), 400.0, 4.0);
    rig.engine.post (ssb::Command::make (ssb::Command::Type::release, "a"));
    rig.render (0.4);
    // what was left of the loop pass (under 0.1 s), then the 800 Hz tail, then nothing though the release is long
    double tailFrom = -1;
    for (double t = 0; t < 0.2 && tailFrom < 0; t += 0.005)
        if (std::abs (rig.hz (t, t + 0.02) - 800.0) < 10) tailFrom = t;
    CHECK (tailFrom >= 0);
    CHECK (rig.rms (tailFrom + 0.12, 0.4) < 1e-4);
    CHECK (rig.engine.activeVoices() == 0);
}

TEST ("engine: loop markers at their defaults (0 and 1) loop the clip as before")
{
    Rig rig;
    rig.add ("a", parts ({ 200, 400 }, 0.1), [] (auto& s) { s.repeat = 2; s.release = 0.005f; });
    rig.commit();
    rig.press ("a");
    rig.render (0.6);
    CHECK_NEAR (rig.hz (0.21, 0.29), 200.0, 4.0);   // the second pass starts at START again
    CHECK_NEAR (rig.hz (0.31, 0.39), 400.0, 4.0);
    CHECK (rig.rms (0.42, 0.6) < 1e-4);
}

TEST ("engine: trigger modes -- STOP releases on a second press, choke groups cut each other")
{
    Rig rig;
    rig.add ("a", sine (200, 2), [] (auto& s) { s.mode = ssb::TriggerMode::stop; s.release = 0.01f; s.choke = 1; });
    rig.add ("b", sine (300, 2), [] (auto& s) { s.choke = 1; });
    juce::Array<juce::var> pads { "a", "b" };
    rig.set ("pads", pads);
    rig.commit();
    rig.press ("a");
    rig.render (0.2);
    CHECK (rig.engine.activeVoices() == 1);
    rig.press ("a");   // STOP: second press releases
    rig.render (0.2);
    CHECK (rig.engine.activeVoices() == 0);
    rig.press ("a");
    rig.render (0.1);
    rig.press ("b");   // same choke group: a stops
    rig.render (0.2);
    CHECK (rig.engine.activeVoices() == 1);
    CHECK_NEAR (rig.hz (0.1, 0.2), 300.0, 3.0);
}

TEST ("engine: keyboard play follows the root note; MIDI pads answer their notes")
{
    Rig rig;
    rig.add ("a", sine (440, 3), [] (auto& s) { s.rootNote = 69; s.release = 0.01f; });
    rig.set ("play", true);
    rig.set ("playable", "a");
    rig.commit();
    rig.render (0.5, { on (0.0, 81) });   // an octave above the root
    CHECK_NEAR (rig.hz (0.1, 0.4), 880.0, 4.0);
    rig.render (0.3, { off (0.0, 81) });
    CHECK (rig.engine.activeVoices() == 0);

    Rig pads;
    pads.add ("kick", sine (60, 1));
    juce::Array<juce::var> pair { 36, "kick" };
    juce::Array<juce::var> notes { juce::var (pair) };
    pads.set ("padNotes", notes);
    pads.commit();
    pads.render (0.4, { on (0.0, 36) });
    CHECK_NEAR (pads.hz (0.05, 0.35), 60.0, 1.5);
}

TEST ("engine: SFZ zones are chosen by key and velocity")
{
    Rig rig;
    auto& inst = rig.add ("inst", sine (440, 2));
    ssb::Zone low, high;
    low.sample = sine (220, 2);  low.lokey = 0;  low.hikey = 59; low.keycenter = 57;
    high.sample = sine (880, 2); high.lokey = 60; high.hikey = 127; high.keycenter = 81;
    low.hivel = 127; high.hivel = 127;
    inst.zones = { low, high };
    rig.set ("play", true);
    rig.set ("playable", "inst");
    rig.commit();
    rig.render (0.4, { on (0.0, 57) });
    CHECK_NEAR (rig.hz (0.1, 0.35), 220.0, 2.0);
    rig.render (0.4, { off (0.0, 57), on (0.05, 81) });
    CHECK_NEAR (rig.hz (0.15, 0.38), 880.0, 5.0);
}

TEST ("engine: mono glide slides between held notes")
{
    Rig rig;
    rig.add ("a", sine (220, 4), [] (auto& s) { s.rootNote = 57; });
    rig.set ("play", true);
    rig.set ("mono", true);
    rig.set ("glide", 0.2);
    rig.set ("playable", "a");
    rig.commit();
    rig.render (1.0, { on (0.0, 57), on (0.3, 69) });
    CHECK_NEAR (rig.hz (0.1, 0.28), 220.0, 2.0);
    const double mid = rig.hz (0.36, 0.44);
    CHECK (mid > 240 && mid < 420);          // on its way
    CHECK_NEAR (rig.hz (0.6, 0.95), 440.0, 4.0);
    CHECK (rig.engine.activeVoices() == 1);   // one voice, slid rather than retriggered
}

TEST ("engine: the low-pass filter removes what is above its cutoff")
{
    Rig open, closed;
    open.add ("a", sine (5000, 1));
    closed.add ("a", sine (5000, 1), [] (auto& s) { s.cutoff = 300; });
    open.commit();
    closed.commit();
    open.press ("a");
    closed.press ("a");
    open.render (0.3);
    closed.render (0.3);
    CHECK (closed.rms (0.1, 0.3) < 0.02 * open.rms (0.1, 0.3));
}

TEST ("engine: a patch's VCO modulates its main voice (FM), and a MOD-only VCO is not heard")
{
    auto patch = [] (bool fm)
    {
        auto rig = std::make_unique<Rig>();
        auto& carrier = rig->add ("carrier", sine (440, 3), [&] (auto& s)
        {
            s.rootNote = 69;
            if (fm) s.mod.routes.push_back ({ ssb::ModSource::vco2, ssb::ModDest::pitch, 0.35f });
        });
        rig->add ("mod", sine (440, 3), [] (auto& s) { s.rootNote = 69; });
        ssb::Link link;
        link.index = 1;
        link.soundId = "mod";
        link.audible = false;
        carrier.links.push_back (link);
        rig->set ("play", true);
        rig->set ("playable", "carrier");
        rig->commit();
        rig->render (0.5, { on (0.0, 69) });
        return rig;
    };
    auto plain = patch (false);
    auto fm = patch (true);
    CHECK_NEAR (plain->hz (0.1, 0.45), 440.0, 2.0);     // the silent VCO adds nothing
    CHECK (plain->engine.activeVoices() == 2);          // but it runs
    // FM smears the zero crossings: the waveforms differ substantially
    double diff = 0;
    for (size_t i = (size_t) (0.1 * rate); i < (size_t) (0.45 * rate); ++i)
        diff += std::abs (plain->left[i] - fm->left[i]);
    CHECK (diff / (0.35 * rate) > 0.1);
}

TEST ("adaptive tuning: the tuner is the page's, chord for chord (src/audio/adaptiveTuning.test.ts's fixture)")
{
    const auto json = juce::JSON::parse (juce::File (SSB_TESTS_DIR "/adaptive-tuning-fixture.json"));
    const auto* events = json.getProperty ("events", {}).getArray();
    CHECK (events != nullptr);
    CHECK (events->size() == 120);
    const std::pair<const char*, ssb::TuningMode> modes[] = {
        { "eased", ssb::TuningMode::eased }, { "strict", ssb::TuningMode::strict },
        { "septimal", ssb::TuningMode::septimal }, { "tonal", ssb::TuningMode::tonal },
    };
    double worst = 0;
    for (const auto& [name, mode] : modes)
    {
        ssb::AdaptiveTuner tuner;
        tuner.mode = mode;
        for (const auto& e : *events)
        {
            ssb::AdaptiveTuner::Ages held, ringing;
            for (int pc = 0; pc < 12; ++pc)
            {
                held[(size_t) pc] = (double) e.getProperty ("held", {})[pc];
                ringing[(size_t) pc] = (double) e.getProperty ("ringing", {})[pc];
            }
            tuner.chord (held, ringing, (double) e.getProperty ("now", {}));
            const auto want = e.getProperty ("out", {}).getProperty (name, {});
            worst = std::max (worst, std::abs (tuner.line - (double) want[0]));
            for (int pc = 0; pc < 12; ++pc)
                worst = std::max (worst, std::abs (tuner.cents (pc) - (double) want[pc + 1]));
        }
    }
    CHECK_NEAR (worst, 0.0, 1e-6);
}

namespace
{
/** A patch of sines at A 440: VCO 1 tuned by `main`, and VCO 2 an octave up, tuned by `upper`. */
void tuningPatch (Rig& rig, ssb::TuningMode main, ssb::TuningMode upper, float upperDepth = 1)
{
    auto& carrier = rig.add ("carrier", sine (440, 8), [] (auto& s) { s.rootNote = 69; s.release = 0.01f; });
    carrier.tuning = main;
    rig.add ("upper", sine (440, 8), [] (auto& s) { s.rootNote = 69; s.release = 0.01f; });
    ssb::Link link;
    link.index = 1;
    link.soundId = "upper";
    link.transpose = 12;
    link.tuning = upper;
    link.tuningDepth = upperDepth;
    carrier.links.push_back (link);
    rig.set ("play", true);
    rig.set ("playable", "carrier");
    rig.commit();
}
constexpr double a4 = 440, cs5 = 554.365, e5 = 659.255;
}

TEST ("engine: adaptive tuning tunes a chord VCO by VCO: pure in one, equal tempered in the other")
{
    Rig rig;
    tuningPatch (rig, ssb::TuningMode::eased, ssb::TuningMode::et);
    rig.render (1.2, { on (0.05, 69), on (0.05, 73), on (0.05, 76) });
    // the major triad: root +4, third -10, fifth +6
    CHECK_NEAR (rig.peakCents (0.2, 1.2, a4), 3.9, 0.5);
    CHECK_NEAR (rig.peakCents (0.2, 1.2, cs5), -9.8, 0.5);
    CHECK_NEAR (rig.peakCents (0.2, 1.2, e5), 5.9, 0.5);
    // VCO 2 plays the same chord an octave up, left on ET
    CHECK_NEAR (rig.peakCents (0.2, 1.2, 2 * a4), 0.0, 0.5);
    CHECK_NEAR (rig.peakCents (0.2, 1.2, 2 * cs5), 0.0, 0.5);
    CHECK_NEAR (rig.peakCents (0.2, 1.2, 2 * e5), 0.0, 0.5);
}

TEST ("engine: tuning DEPTH scales a VCO's tuning, and TRANS keeps the tuning of the key")
{
    Rig rig;
    tuningPatch (rig, ssb::TuningMode::et, ssb::TuningMode::eased, 0.5f);
    rig.render (1.2, { on (0.05, 69), on (0.05, 73), on (0.05, 76) });
    CHECK_NEAR (rig.peakCents (0.2, 1.2, a4), 0.0, 0.5);
    CHECK_NEAR (rig.peakCents (0.2, 1.2, 2 * a4), 2.0, 0.5);
    CHECK_NEAR (rig.peakCents (0.2, 1.2, 2 * cs5), -4.9, 0.5);
    CHECK_NEAR (rig.peakCents (0.2, 1.2, 2 * e5), 2.9, 0.5);
}

TEST ("engine: a FIXED VCO takes the chord's tuning for its note, and the line otherwise")
{
    const auto drone = [] (int fixedNote)
    {
        auto rig = std::make_unique<Rig>();
        tuningPatch (*rig, ssb::TuningMode::et, ssb::TuningMode::strict);
        auto& link = rig->sounds["carrier"]->links[0];
        link.track = false;
        link.transpose = 0;
        link.fixedNote = fixedNote;
        rig->commit();
        rig->render (1.2, { on (0.05, 69), on (0.05, 73), on (0.05, 76) });
        return rig;
    };
    CHECK_NEAR (drone (88)->peakCents (0.2, 1.2, 2 * e5), 5.9, 0.5);                    // E: the chord's fifth
    CHECK_NEAR (drone (86)->peakCents (0.2, 1.2, 1174.659), 0.0, 0.5);                  // D: not in the chord
}

TEST ("engine: adaptive tuning moves a held note only a step when the chord comes to it")
{
    Rig rig;
    tuningPatch (rig, ssb::TuningMode::eased, ssb::TuningMode::eased);
    rig.render (2.0, { on (0.05, 69), on (0.5, 73) });
    CHECK_NEAR (rig.peakCents (0.08, 0.48, a4), 0.0, 0.8);    // alone: equal temperament
    CHECK_NEAR (rig.peakCents (0.7, 2.0, a4), 3.0, 0.5);      // by the third's arrival: 3 cents, not the 7 it wants
    CHECK_NEAR (rig.peakCents (0.7, 2.0, cs5) - rig.peakCents (0.7, 2.0, a4), 386.31 - 400, 0.7);   // and the third is pure
}

TEST ("engine: adaptive tuning reads the chord from what sounds: the pedal keeps a note in it, and a lifted one lets go")
{
    Rig rig;
    tuningPatch (rig, ssb::TuningMode::strict, ssb::TuningMode::et);
    // A is down with the pedal when it's lifted from the key: it still counts for the C sharp
    rig.render (1.0, { { 0, 0xb0, 64, 127 }, on (0.05, 69), off (0.2, 69), on (0.3, 73), on (0.3, 76) });
    CHECK_NEAR (rig.peakCents (0.6, 1.0, cs5) - rig.peakCents (0.6, 1.0, a4), -13.7, 1.0);
    rig.render (0.2, { { 0, 0xb0, 64, 0 }, off (0.05, 73), off (0.05, 76) });
    CHECK (rig.engine.activeVoices() == 0);
    // silence, then a lone note: back on the line
    rig.render (0.6, { on (0.05, 69) });
    CHECK (std::abs (rig.peakCents (0.2, 0.6, a4)) < 8.0);
}

TEST ("engine: a held chord follows the tuning as it is changed")
{
    Rig rig;
    tuningPatch (rig, ssb::TuningMode::eased, ssb::TuningMode::et);
    rig.render (0.5, { on (0.05, 69), on (0.05, 73), on (0.05, 76) });
    rig.sounds["carrier"]->tuning = ssb::TuningMode::et;
    rig.commit();
    rig.render (1.0);
    CHECK_NEAR (rig.peakCents (0.1, 1.0, cs5), 0.0, 0.5);
}

TEST ("engine: the page's tuning reaches a sound and its links")
{
    const auto json = juce::JSON::parse (R"({ "id": "a", "audioId": "a", "s": {}, "tuning": "tonal", "tuningDepth": 0.25,
        "links": [ { "index": 1, "soundId": "b", "tuning": "septimal", "tuningDepth": 0.5 },
                   { "index": 2, "soundId": "c" } ] })");
    const auto sound = ssb::soundFromJson (json, [] (const std::string&) { return ssb::SamplePtr {}; });
    CHECK (sound->tuning == ssb::TuningMode::tonal);
    CHECK_NEAR (sound->tuningDepth, 0.25f, 1e-6f);
    CHECK (sound->links[0].tuning == ssb::TuningMode::septimal);
    CHECK_NEAR (sound->links[0].tuningDepth, 0.5f, 1e-6f);
    CHECK (sound->links[1].tuning == ssb::TuningMode::et);
}

TEST ("engine: sustain pedal holds released notes until it lifts")
{
    Rig rig;
    rig.add ("a", sine (220, 4), [] (auto& s) { s.rootNote = 57; s.release = 0.01f; });
    rig.set ("play", true);
    rig.set ("playable", "a");
    rig.commit();
    rig.render (0.6, { { 0, 0xb0, 64, 127 }, on (0.05, 57), off (0.2, 57) });
    CHECK (rig.engine.activeVoices() == 1);
    rig.render (0.2, { { 0, 0xb0, 64, 0 } });
    CHECK (rig.engine.activeVoices() == 0);
}

TEST ("engine: live settings changes reach a sounding voice")
{
    Rig rig;
    rig.add ("a", sine (440, 3));
    rig.commit();
    rig.press ("a");
    rig.render (0.3);
    CHECK_NEAR (rig.hz (0.1, 0.28), 440.0, 2.0);
    rig.add ("a", sine (440, 3), [] (auto& s) { s.pitch = 7; });
    rig.commit();
    rig.render (0.3);
    CHECK_NEAR (rig.hz (0.05, 0.28), 440.0 * std::pow (2.0, 7 / 12.0), 4.0);
}

TEST ("engine: master volume and mute")
{
    Rig rig;
    rig.add ("a", sine (440, 3));
    rig.set ("volume", 0.5);
    rig.commit();
    rig.press ("a");
    rig.render (0.3);
    const double half = rig.rms (0.1, 0.3);
    CHECK_NEAR (half, 0.5 * std::sqrt (0.5), 0.03);   // sine RMS; a centred voice passes at full level (as in the page)
    rig.set ("muted", true);
    rig.commit();
    rig.render (0.2);
    CHECK (rig.rms (0.05, 0.2) < 1e-6);
}

TEST ("engine: a sound's delay echoes after its delay time; its reverb rings after it stops")
{
    Rig dly;
    dly.add ("a", sine (440, 0.1), [] (auto& s) { s.repeat = 1; s.release = 0.005f; s.delayMix = 1; s.delayTime = 0.3f; s.delayFeedback = 0; });
    dly.commit();
    dly.press ("a");
    dly.render (0.6);
    CHECK (dly.rms (0.12, 0.28) < 1e-4);   // gap
    CHECK (dly.rms (0.31, 0.39) > 0.05);   // echo
    CHECK (dly.rms (0.45, 0.6) < 1e-4);    // no feedback: one echo

    Rig rev;
    rev.add ("a", sine (440, 0.1), [] (auto& s) { s.repeat = 1; s.release = 0.005f; s.reverbMix = 1; s.reverbSize = 1; s.reverbDecay = 2; });
    rev.commit();
    // the impulse loads on JUCE's background thread, in real time; offline rendering outruns it
    std::this_thread::sleep_for (std::chrono::milliseconds (300));
    rev.render (0.1);
    rev.press ("a");
    rev.render (1.0);
    CHECK (rev.rms (0.2, 0.5) > 1e-3);     // tail after the 0.1 s note
    CHECK (rev.rms (0.95, 1.0) < rev.rms (0.2, 0.3));
}

TEST ("engine: master delay repeats the whole mix")
{
    Rig rig;
    rig.add ("a", sine (440, 0.1), [] (auto& s) { s.repeat = 1; s.release = 0.005f; });
    juce::var fx (new juce::DynamicObject());
    fx.getDynamicObject()->setProperty ("delayMix", 1.0);
    fx.getDynamicObject()->setProperty ("delayTime", 0.25);
    fx.getDynamicObject()->setProperty ("delayFeedback", 0.0);
    rig.set ("fx", fx);
    rig.commit();
    rig.press ("a");
    rig.render (0.5);
    CHECK (rig.rms (0.26, 0.34) > 0.05);
}

TEST ("engine: a grain cloud plays grains around GRAIN POS at the note's pitch, for as long as REPEAT says")
{
    Rig rig;
    // 1 s of 440 Hz, grains of 80 ms (GRAIN 12.5 Hz), two overlapping on each side
    rig.add ("a", sine (440, 1.0), [] (auto& s) { cloud (s, 12.5f); s.repeat = 1; s.release = 0.01f; });
    rig.commit();
    rig.press ("a");
    rig.render (1.4);
    CHECK (rig.rms (0.1, 0.9) > 0.1);                      // overlapping grains keep it sounding
    // grains keep the sample's pitch; overlapping grains at different phases smear the zero
    // crossings a little (as they do in the page), hence the wider tolerance
    CHECK_NEAR (rig.hz (0.2, 0.8), 440.0, 15.0);
    CHECK (rig.rms (1.15, 1.4) < 1e-4);                     // one pass of the 1 s clip, then done
    CHECK (rig.engine.activeVoices() == 0);
}

TEST ("engine: grains follow the ADSR -- the attack ramps, the decay settles on SUSTAIN, the release fades over its length")
{
    for (const bool stretch : { false, true })
    {
        Rig rig;
        // 4 s of 220 Hz, held (REPEAT ∞): ATTACK 0.5 s, DECAY 0.3 s to SUSTAIN 0.5, RELEASE 0.6 s
        rig.add ("a", sine (220, 4.0), [stretch] (auto& s) {
            if (stretch) s.stretch = true; else cloud (s, 20.0f);
            s.repeat = 0; s.mode = ssb::TriggerMode::hold;
            s.attack = 0.5f; s.decay = 0.3f; s.sustain = 0.5f; s.release = 0.6f;
        });
        rig.commit();
        rig.press ("a");
        rig.render (2.0);
        const double early = rig.rms (0.05, 0.15);    // a fifth of the way up the attack
        const double peak = rig.rms (0.45, 0.55);     // the top of the attack
        const double held = rig.rms (1.4, 1.9);       // on SUSTAIN
        CHECK (early < 0.45 * peak);
        CHECK (held > 0.35 * peak && held < 0.7 * peak);
        rig.engine.post (ssb::Command::make (ssb::Command::Type::release, "a"));
        rig.render (1.2);
        // (each render starts its own buffer: times from the note-off)
        const double releasing = rig.rms (0.2, 0.35);  // a third of the way through the release
        CHECK (releasing > 0.2 * held);               // not cut off at the note-off...
        CHECK (releasing < 0.85 * held);              // ...but falling
        CHECK (rig.rms (0.9, 1.2) < 1e-3);            // and gone once the release is over
    }
}

TEST ("engine: grains played from the keyboard follow the ADSR, as the patch's main VCO and as a linked one")
{
    const auto adsr = [] (ssb::Settings& s) {
        cloud (s, 20.0f);
        s.rootNote = 57; s.repeat = 0;
        s.attack = 0.5f; s.decay = 0.3f; s.sustain = 0.5f; s.release = 0.6f;
    };
    for (const bool linked : { false, true })
    {
        Rig rig;
        auto& main = rig.add ("main", sine (220, 4.0), [&] (auto& s) {
            if (linked) { s.rootNote = 57; s.volume = 0; s.release = 0.01f; }   // silent: VCO 2 is what's heard
            else adsr (s);
        });
        if (linked)
        {
            rig.add ("vco2", sine (220, 4.0), adsr);
            ssb::Link link;
            link.index = 1;
            link.soundId = "vco2";
            link.audible = true;
            main.links.push_back (link);
        }
        rig.set ("play", true);
        rig.set ("playable", "main");
        rig.commit();
        rig.render (2.0, { on (0.0, 57) });
        const double early = rig.rms (0.05, 0.15);
        const double peak = rig.rms (0.45, 0.55);
        const double held = rig.rms (1.4, 1.9);
        CHECK (peak > 0.01);
        CHECK (early < 0.45 * peak);
        CHECK (held > 0.35 * peak && held < 0.7 * peak);
        rig.render (1.2, { off (0.0, 57) });
        const double releasing = rig.rms (0.2, 0.35);
        CHECK (releasing > 0.2 * held);
        CHECK (releasing < 0.85 * held);
        CHECK (rig.rms (0.9, 1.2) < 1e-3);
    }
}

TEST ("engine: the ADSR knobs act on a held note -- SUSTAIN turned mid-note moves it, RELEASE turned before note-off is the one used")
{
    for (const bool grains : { true, false })
    {
        Rig rig;
        rig.add ("a", sine (220, 6.0), [grains] (auto& s) {
            if (grains) cloud (s, 20.0f);
            s.repeat = 0; s.mode = ssb::TriggerMode::hold;
            s.attack = 0.05f; s.decay = 0.1f; s.sustain = 0.25f; s.release = 0.1f;
        });
        rig.commit();
        rig.press ("a");
        rig.render (1.0);
        const double low = rig.rms (0.5, 0.9);
        // SUSTAIN up to 1, and RELEASE to 1 s, while it's held
        const auto edit = [&rig] (float sustain, float release) {
            auto next = std::make_shared<ssb::Sound> (*rig.sounds["a"]);
            next->s.sustain = sustain;
            next->s.release = release;
            rig.sounds["a"] = next;
            rig.commit();
        };
        edit (1.0f, 1.0f);
        rig.render (1.0);
        const double high = rig.rms (0.3, 0.9);
        CHECK (high > 3.0 * low);                         // a quarter of the level, then all of it
        rig.engine.post (ssb::Command::make (ssb::Command::Type::release, "a"));
        rig.render (1.5);
        CHECK (rig.rms (0.3, 0.45) > 0.3 * high);          // the new 1 s release: still well up after 0.3 s
        CHECK (rig.rms (1.2, 1.5) < 1e-3);                 // and gone after it
    }
}

// ---------------------------------------------------------------------------------- the PROMPT GARDEN's stitch

namespace
{
/** Sound `id`'s audio swapped for `sample` (as the page sends it after the garden's stitch), `stitch` s crossfade. */
void regrow (Rig& rig, const std::string& id, ssb::SamplePtr sample, float stitch, const std::string& audioId)
{
    auto next = std::make_shared<ssb::Sound> (*rig.sounds[id]);
    next->audioId = audioId;
    next->sample = sample;
    next->stitch = stitch;
    rig.sounds[id] = next;
    rig.commit();
}

double maxStep (const std::vector<float>& x, double from, double to)
{
    double m = 0;
    for (auto i = (size_t) (from * rate) + 1; i < (size_t) (to * rate) && i < x.size(); ++i)
        m = std::max (m, (double) std::abs (x[i] - x[i - 1]));
    return m;
}
} // namespace

/** a magnitude at `hz` over [from, to) of the render (Goertzel), as an amplitude */
static double hzLevel (const Rig& rig, double hz, double from, double to)
{
    const auto a = (size_t) (from * rate), b = std::min (rig.left.size(), (size_t) (to * rate));
    const double w = 2 * ssb::dsp::pi * hz / rate, c = 2 * std::cos (w);
    double s1 = 0, s2 = 0;
    for (size_t i = a; i < b; ++i)
    {
        const double s0 = rig.left[i] + c * s1 - s2;
        s2 = s1;
        s1 = s0;
    }
    return 2 * std::sqrt (std::max (0.0, s1 * s1 + s2 * s2 - c * s1 * s2)) / (double) (b - a);
}

TEST ("garden: new audio comes into a sounding pad at once, the old clip under it through STITCH, never stopping")
{
    Rig rig;
    // a quarter second of 440 Hz (110 whole cycles: it loops without a seam)
    rig.add ("a", sine (440, 0.25)).stitch = 0.3f;
    rig.commit();
    rig.press ("a");
    rig.render (0.1);
    regrow (rig, "a", sine (660, 0.25), 0.3f, "b.wav");
    rig.render (1.0);
    // no waiting for the old clip's loop: both are there from the start of the fade, the new one alone after it
    CHECK (hzLevel (rig, 660, 0.1, 0.2) > 0.2);
    CHECK (hzLevel (rig, 440, 0.1, 0.2) > 0.2);
    CHECK_NEAR (rig.hz (0.4, 0.95), 660.0, 3.0);
    // never silent through the stitch, and no click: no step bigger than the sines' own steepest
    for (double t = 0.0; t < 0.9; t += 0.05)
        CHECK (rig.rms (t, t + 0.05) > 0.2);
    CHECK (maxStep (rig.left, 0.0, 1.0) < 0.15);
    CHECK (rig.engine.activeVoices() == 1);
}

TEST ("garden: a long STITCH overlaps many loops of the old clip and the new, then leaves only the new")
{
    Rig rig;
    rig.add ("a", sine (440, 0.25)).stitch = 4.0f;
    rig.commit();
    rig.press ("a");
    rig.render (0.1);
    regrow (rig, "a", sine (660, 0.25), 4.0f, "b.wav");
    rig.render (5.0);
    // the fade starts at once; half way through the 4 s of it (16 loops of each) both are there, about equally
    const double old = hzLevel (rig, 440, 2.0, 2.3), fresh = hzLevel (rig, 660, 2.0, 2.3);
    CHECK (old > 0.15);
    CHECK (fresh > 0.15);
    CHECK (std::abs (old - fresh) < 0.25);
    // early on the old one leads, and after the fade it's gone
    CHECK (hzLevel (rig, 440, 0.3, 0.6) > hzLevel (rig, 660, 0.3, 0.6));
    CHECK (hzLevel (rig, 440, 4.4, 4.9) < 0.02);
    CHECK_NEAR (rig.hz (4.4, 4.9), 660.0, 3.0);
    CHECK (maxStep (rig.left, 0.0, 5.0) < 0.15);
}

TEST ("garden: without STITCH a sounding pad finishes on the audio it started with")
{
    Rig rig;
    rig.add ("a", sine (440, 0.25));
    rig.commit();
    rig.press ("a");
    rig.render (0.1);
    regrow (rig, "a", sine (660, 0.25), 0.0f, "b.wav");
    rig.render (0.6);
    CHECK_NEAR (rig.hz (0.1, 0.55), 440.0, 3.0);
}

TEST ("garden: grains crossfade -- the old audio and the new both heard through STITCH, then only the new")
{
    Rig rig;
    rig.add ("a", sine (440, 1.0), [] (auto& s) { cloud (s, 12.5f); }).stitch = 3.0f;
    rig.commit();
    rig.press ("a");
    rig.render (0.5);
    const double before = rig.rms (0.1, 0.5);
    regrow (rig, "a", sine (660, 1.0), 3.0f, "b.wav");
    // the first 1.5 s of the 3 s fade: two voices, the old audio's and the new one's; the old pitch leads at first
    rig.render (1.5);
    CHECK (rig.engine.activeVoices() == 2);
    CHECK_NEAR (rig.hz (0.0, 0.3), 440.0, 15.0);
    for (double t = 0.0; t < 1.4; t += 0.2)
        CHECK (rig.rms (t, t + 0.2) > 0.5 * before);   // equal power: never a hole
    // the rest of it, and after: only the new, on one voice, as loud as before
    rig.render (3.0);
    for (double t = 0.0; t < 2.8; t += 0.2)
        CHECK (rig.rms (t, t + 0.2) > 0.5 * before);
    CHECK_NEAR (rig.hz (2.0, 2.9), 660.0, 15.0);
    CHECK (rig.rms (2.0, 2.9) > 0.6 * before);
    CHECK (rig.engine.activeVoices() == 1);
}

TEST ("garden: a note let go during a grain crossfade lets both voices go")
{
    Rig rig;
    rig.add ("a", sine (440, 1.0), [] (auto& s) { cloud (s, 12.5f); s.release = 0.05f; s.mode = ssb::TriggerMode::hold; }).stitch = 3.0f;
    rig.commit();
    rig.press ("a");
    rig.render (0.3);
    regrow (rig, "a", sine (660, 1.0), 3.0f, "b.wav");
    rig.render (1.0);
    CHECK (rig.engine.activeVoices() == 2);
    rig.engine.post (ssb::Command::make (ssb::Command::Type::release, "a"));
    rig.render (1.0);
    CHECK (rig.engine.activeVoices() == 0);
}

TEST ("garden: a sound's STITCH comes from the page, held to 0..10 s")
{
    const auto parse = [] (const char* json) { return ssb::soundFromJson (juce::JSON::parse (json), {})->stitch; };
    CHECK_NEAR (parse (R"({"id": "a", "audioId": "x", "stitch": 0.08})"), 0.08, 1e-6);
    CHECK_NEAR (parse (R"({"id": "a", "audioId": "x", "stitch": 9})"), 9.0, 1e-6);
    CHECK_NEAR (parse (R"({"id": "a", "audioId": "x", "stitch": 14})"), 10.0, 1e-6);
    CHECK (parse (R"({"id": "a", "audioId": "x"})") == 0.0f);
}

TEST ("engine: STRETCH plays at half speed without changing pitch")
{
    Rig rig;
    rig.add ("a", sine (440, 0.5), [] (auto& s) { s.stretch = true; s.speed = 0.5f; s.repeat = 1; s.release = 0.01f; });
    rig.commit();
    rig.press ("a");
    rig.render (1.3);
    CHECK (rig.rms (0.1, 0.9) > 0.1);                       // a 0.5 s clip lasts 1 s
    CHECK_NEAR (rig.hz (0.2, 0.8), 440.0, 8.0);
    CHECK (rig.rms (1.1, 1.3) < 1e-4);
}

TEST ("engine: an SFZ region LFO on pitch makes vibrato")
{
    auto render = [] (float depth)
    {
        auto rig = std::make_unique<Rig>();
        auto& inst = rig->add ("inst", sine (440, 3));
        ssb::Zone z;
        z.sample = sine (440, 3);
        z.keycenter = 69;
        ssb::ZoneLfo l;
        l.target = ssb::ZoneLfo::Target::pitch;
        l.freq = 5;
        l.depth = depth;   // cents
        z.lfos.push_back (l);
        inst.zones = { z };
        rig->set ("play", true);
        rig->set ("playable", "inst");
        rig->commit();
        rig->render (1.0, { on (0.0, 69) });
        return rig;
    };
    auto flat = render (0), vib = render (100);
    // at the LFO's peak (t = 50 ms into a 5 Hz cycle) the pitch is a semitone up
    CHECK_NEAR (flat->hz (0.03, 0.07), 440.0, 15.0);
    CHECK (vib->hz (0.03, 0.07) > 455.0);
    CHECK (vib->hz (0.13, 0.17) < 425.0);
}

TEST ("engine: a synced delay follows the host's tempo, not the page's")
{
    Rig rig;
    rig.add ("a", sine (440, 0.05), [] (auto& s) { s.repeat = 1; s.release = 0.005f; });
    juce::var fx (new juce::DynamicObject());
    fx.getDynamicObject()->setProperty ("delayMix", 1.0);
    fx.getDynamicObject()->setProperty ("delayFeedback", 0.0);
    fx.getDynamicObject()->setProperty ("delaySync", true);
    fx.getDynamicObject()->setProperty ("delayBeats", 1.0);   // a quarter note
    rig.set ("fx", fx);
    rig.set ("bpm", 90);                                     // the page's own tempo: 0.667 s
    rig.commit();
    rig.host = { 120, 0, true };                              // the host's: 0.5 s
    rig.press ("a");
    rig.render (0.8);
    CHECK (rig.rms (0.49, 0.56) > 0.05);
    CHECK (rig.rms (0.64, 0.72) < 1e-3);
}

namespace
{
/** A 2 s log sweep, 200 Hz -> 2 kHz: where a grain reads from, you can hear (and measure). */
ssb::SamplePtr sweep()
{
    auto s = std::make_shared<ssb::Sample>();
    s->rate = rate;
    const auto n = (size_t) (2 * rate);
    s->channels.assign (1, std::vector<float> (n));
    double ph = 0;
    for (size_t i = 0; i < n; ++i)
    {
        ph += 2 * ssb::dsp::pi * 200 * std::pow (10.0, (double) i / rate / 2) / rate;
        s->channels[0][i] = (float) (0.8 * std::sin (ph));
    }
    return s;
}

/** The period (s) of the output's amplitude envelope: how often grains start. */
double envelopePeriod (const std::vector<float>& x, double from, double to)
{
    const auto a = (size_t) (from * rate), b = (size_t) (to * rate);
    std::vector<double> env;
    for (size_t i = a; i + 96 < b; i += 96)   // 2 ms windows
    {
        double s = 0;
        for (size_t j = 0; j < 96; ++j) s += std::abs (x[i + j]);
        env.push_back (s / 96);
    }
    double mean = 0;
    for (auto e : env) mean += e;
    mean /= (double) env.size();
    size_t best = 0;
    double bestScore = -1;
    for (size_t lag = 8; lag < env.size() / 2; ++lag)   // 16 ms and up
    {
        double s = 0;
        for (size_t i = 0; i + lag < env.size(); ++i) s += (env[i] - mean) * (env[i + lag] - mean);
        if (s > bestScore) { bestScore = s; best = lag; }
    }
    return (double) best * 96 / rate;
}
} // namespace

// ------------------------------------------------------------------ the grain cloud: Granulator II's voice

namespace
{
/** A cloud played from the keyboard at MIDI `note` (the pad's ROOT is C4). */
std::unique_ptr<Rig> keyed (ssb::SamplePtr sample, std::function<void (ssb::Settings&)> tweak, int note, double seconds)
{
    auto rig = std::make_unique<Rig>();
    rig->add ("a", sample, std::move (tweak));
    rig->set ("play", true);
    rig->set ("playable", "a");
    rig->commit();
    rig->render (seconds, { on (0.0, note) });
    return rig;
}
} // namespace

TEST ("engine: GRAIN POS picks where in the sample grains read from")
{
    auto play = [] (float pos)
    {
        auto rig = std::make_unique<Rig>();
        rig->add ("a", sweep(), [pos] (auto& s) { cloud (s, 15); s.grainPos = pos; });
        rig->commit();
        rig->press ("a");
        rig->render (0.6);
        return rig->hz (0.15, 0.55);
    };
    // 200 * 10^pos Hz; a 66 ms grain hears a little of the sweep, hence the tolerance
    CHECK_NEAR (play (0.1f), 252.0, 30.0);
    CHECK_NEAR (play (0.5f), 632.0, 60.0);
    CHECK_NEAR (play (0.9f), 1589.0, 120.0);
}

TEST ("engine: GRAIN is how often grains start; each lasts one period, and two overlap")
{
    Rig rig;
    rig.add ("a", dc (0.5f, 3), [] (auto& s) { cloud (s, 10); });
    rig.commit();
    rig.press ("a");
    rig.render (1.2);
    // two sine windows half a period apart: a ripple at twice GRAIN (sin + cos)
    CHECK_NEAR (envelopePeriod (rig.left, 0.1, 1.1), 0.05, 0.006);
    std::vector<ssb::GrainView> grains;
    rig.engine.readGrains (grains, 1000);
    // two at the note on each side, then two a period on each side
    CHECK_NEAR ((double) grains.size(), 4 + 1.2 * 10 * 2 * 2, 3.0);
    for (const auto& g : grains)
        CHECK_NEAR (g.dur, 0.1, 1e-4);
}

TEST ("engine: short grains are a pitched tone that follows the keyboard (G<KEY)")
{
    auto at = [] (int note, float key)
    {
        return keyed (sine (500, 2), [key] (auto& s) { cloud (s, 100); s.grainFreqKey = key; }, note, 0.6);
    };
    const auto root = at (60, 1);
    CHECK (root->rms (0.1, 0.5) > 0.05);
    CHECK (periodicity (root->left, 0.1, 0.5, 0.01) > 0.98);       // 100 Hz: GRAIN
    const auto octave = at (72, 1);
    CHECK (periodicity (octave->left, 0.1, 0.5, 0.005) > 0.98);    // an octave up: 200 Hz
    const auto fixed = at (72, 0);
    CHECK (periodicity (fixed->left, 0.1, 0.5, 0.01) > 0.98);      // G<KEY 0: GRAIN stays put
    CHECK (fixed->rms (0.1, 0.5) > 0.05);
}

TEST ("engine: T<KEY decides whether the note transposes the sample inside the grains")
{
    auto at = [] (float tuneKey)
    {
        return keyed (sine (440, 2), [tuneKey] (auto& s) { cloud (s, 20); s.grainFreqKey = 0; s.grainTuneKey = tuneKey; }, 72, 0.6);
    };
    CHECK_NEAR (at (1)->hz (0.1, 0.5), 880.0, 20.0);
    CHECK_NEAR (at (0)->hz (0.1, 0.5), 440.0, 15.0);
}

TEST ("engine: SPREAD pulls the left and right grain rates apart, up to two octaves")
{
    Rig rig;
    rig.add ("a", sine (500, 2), [] (auto& s) { cloud (s, 100); s.grainStereo = 1; });
    rig.commit();
    rig.press ("a");
    rig.render (0.6);
    CHECK (periodicity (rig.left, 0.1, 0.5, 0.02) > 0.98);    // GRAIN / 2
    CHECK (periodicity (rig.right, 0.1, 0.5, 0.005) > 0.98);  // GRAIN × 2
}

TEST ("engine: SHAPE squares the window: the overlapping pair sits flat between short bumps")
{
    auto flat = [] (float shape)
    {
        Rig rig;
        rig.add ("a", dc (0.5f, 2), [shape] (auto& s) { cloud (s, 20); s.grainWindow = shape; });
        rig.commit();
        rig.press ("a");
        rig.render (0.6);
        float top = 0;
        for (auto i = (size_t) (0.1 * rate); i < (size_t) (0.5 * rate); ++i) top = std::max (top, std::abs (rig.left[i]));
        // the share of the time the pair is at one window's full level (√2 below the sine pair's top)
        size_t at = 0, n = 0;
        const float one = shape > 0 ? top / 1.63f : top / std::sqrt (2.0f);
        for (auto i = (size_t) (0.1 * rate); i < (size_t) (0.5 * rate); ++i, ++n)
            at += std::abs (std::abs (rig.left[i]) - one) < 0.02f * one;
        return (double) at / (double) n;
    };
    CHECK (flat (0) < 0.3);   // sine windows: always between 1 and √2 of one
    CHECK (flat (1) > 0.9);   // squares half a period wide end to end, a bump where they meet (as in Granulator II)
}

TEST ("engine: SPRAY offsets each grain by up to ±SPRAY ms, or to one side")
{
    auto spread = [] (ssb::SpraySign sign)
    {
        Rig rig;
        rig.add ("a", sine (440, 2), [sign] (auto& s) { cloud (s, 20); s.grainSpray = 200; s.grainSpraySign = sign; });
        rig.commit();
        rig.press ("a");
        rig.render (1.0);
        std::vector<ssb::GrainView> grains;
        rig.engine.readGrains (grains, 1000);
        double lo = 9, hi = -9;
        for (const auto& g : grains)
        {
            lo = std::min (lo, (double) g.pos);
            hi = std::max (hi, (double) g.pos);
        }
        return std::pair { lo, hi };
    };
    const auto [lo, hi] = spread (ssb::SpraySign::sym);   // around POS: 1 s
    CHECK (lo >= 0.8 - 1e-4 && hi <= 1.2 + 1e-4);
    CHECK (hi - lo > 0.3);
    const auto [rlo, rhi] = spread (ssb::SpraySign::right);
    CHECK (rlo >= 1.0 - 1e-4 && rhi > 1.15);
}

TEST ("engine: VOID drops √amount of the grains; T<RND gives each its own pitch")
{
    Rig rig;
    rig.add ("a", sine (440, 3), [] (auto& s)
    {
        cloud (s, 20);
        s.grainAmpMode = ssb::GrainAmpMode::drop;
        s.grainAmp = 0.49f;
        s.grainTuneRnd = 1;
    });
    rig.commit();
    rig.press ("a");
    rig.render (2.0);
    std::vector<ssb::GrainView> grains;
    rig.engine.readGrains (grains, 1000);
    int dropped = 0;
    double lo = 9, hi = 0;
    for (const auto& g : grains)
    {
        dropped += g.gain < 0.5f;
        lo = std::min (lo, (double) g.rate);
        hi = std::max (hi, (double) g.rate);
    }
    CHECK_NEAR ((double) dropped / (double) grains.size(), 0.7, 0.1);
    CHECK (lo >= 0.5 - 1e-6 && hi <= 1.5 + 1e-6 && hi - lo > 0.7);
}

TEST ("engine: FM swings where the grains read, so their pitch wobbles")
{
    auto wobble = [] (bool fm)
    {
        Rig rig;
        rig.add ("a", sine (440, 3), [fm] (auto& s) { cloud (s, 20); s.grainFm = fm; s.grainFmFreq = 3; s.grainFmAmount = 250; });
        rig.commit();
        rig.press ("a");
        rig.render (1.0);
        double lo = 1e9, hi = 0;
        for (double t = 0.1; t < 0.9; t += 0.05)
        {
            const double f = rig.hz (t, t + 0.05);
            lo = std::min (lo, f);
            hi = std::max (hi, f);
        }
        return hi - lo;
    };
    CHECK (wobble (false) < 15);
    CHECK (wobble (true) > 40);   // ± 5 ms at 3 Hz: ± 9 %
}

TEST ("engine: SCAN moves POS from each note at 100 / TIME times real time, for its distance")
{
    auto play = [] (float time, float dist)
    {
        auto rig = std::make_unique<Rig>();
        rig->add ("a", sweep(), [time, dist] (auto& s)
        {
            cloud (s, 15);
            s.grainPos = 0;
            s.grainScanOn = true;
            s.grainScanTime = time;
            s.grainScanDist = dist;
        });
        rig->commit();
        rig->press ("a");
        rig->render (1.0);
        return std::pair { rig->hz (0.15, 0.25), rig->hz (0.75, 0.85) };
    };
    // the 2 s sweep is at 200 × 10^(t / 2) Hz t seconds in
    const auto [early, late] = play (100, 1);
    CHECK_NEAR (early, 252.0, 35.0);
    CHECK_NEAR (late, 502.0, 60.0);
    CHECK_NEAR (play (200, 1).second, 317.0, 40.0);    // half speed
    CHECK_NEAR (play (100, 0.25f).second, 355.0, 45.0); // stopped half a second in
}

TEST ("engine: the grains it starts are reported for the editor's waveform")
{
    Rig rig;
    rig.add ("a", sine (440, 1.0), [] (auto& s) { cloud (s, 20); s.grainPos = 0.25f; });
    rig.commit();
    rig.press ("a", 0.5f);
    rig.render (0.5);
    std::vector<ssb::GrainView> grains;
    rig.engine.readGrains (grains, 1000);
    CHECK_NEAR ((double) grains.size(), 4 + 0.5 * 20 * 2 * 2, 3.0);
    std::vector<ssb::VoiceView> voices;
    double time = 0;
    CHECK (rig.engine.readVoices (voices, time));
    CHECK (voices.size() == 1 && voices[0].grains && std::abs (voices[0].velocity - 0.5f) < 1e-6f);
    int left = 0;
    for (const auto& g : grains)
    {
        CHECK (g.voice == voices[0].id);
        CHECK_NEAR (g.pos, 0.25, 0.001);   // at GRAIN POS
        CHECK_NEAR (g.dur, 0.05, 1e-4);
        CHECK (g.when >= 0 && g.when <= time);
        left += g.stream == 0;
    }
    CHECK_NEAR ((double) left, grains.size() / 2.0, 1.0);   // left and right
    rig.engine.readGrains (grains, 1000);
    CHECK (grains.empty());   // each one once
}

TEST ("engine: clouds saved before the Granulator II model keep their grain length and POS")
{
    auto o = new juce::DynamicObject();   // before 0.2: a SIZE > 0 was on
    o->setProperty ("grainSize", 100);
    o->setProperty ("grainDensity", 4);
    const auto v01 = ssb::settingsFromJson (juce::var (o));
    CHECK (v01.grain);
    CHECK_NEAR (v01.grainFreq, 10.0, 1e-4);
    auto last = new juce::DynamicObject();   // the version before: sprayed, scattered, 80 ms
    last->setProperty ("grain", true);
    last->setProperty ("grainSize", 80);
    last->setProperty ("grainPos", 0.3);
    last->setProperty ("grainWidth", 0.1);
    last->setProperty ("grainScatter", 0.5);
    const auto v03 = ssb::settingsFromJson (juce::var (last));
    CHECK (v03.grain);
    CHECK_NEAR (v03.grainFreq, 12.5, 1e-4);
    CHECK_NEAR (v03.grainPos, 0.3, 1e-6);
    CHECK_NEAR (v03.grainSpray, 0.0, 1e-9);
    auto off = new juce::DynamicObject();
    off->setProperty ("grainSize", 0);
    CHECK (! ssb::settingsFromJson (juce::var (off)).grain);
    auto now = new juce::DynamicObject();
    now->setProperty ("grain", true);
    now->setProperty ("grainFreq", 77);
    auto long_ = new juce::DynamicObject();   // a grain the length of a 20 s sample: below Granulator II's floor
    long_->setProperty ("grain", true);
    long_->setProperty ("grainFreq", 0.05);
    CHECK_NEAR (ssb::settingsFromJson (juce::var (long_)).grainFreq, 0.05, 1e-6);
    now->setProperty ("grainSymmetry", "fall");
    now->setProperty ("grainAmpMode", "void");
    now->setProperty ("grainSpraySign", "left");
    now->setProperty ("grainScanOn", true);
    const auto today = ssb::settingsFromJson (juce::var (now));
    CHECK_NEAR (today.grainFreq, 77.0, 1e-6);
    CHECK (today.grainSymmetry == ssb::GrainSymmetry::fall);
    CHECK (today.grainAmpMode == ssb::GrainAmpMode::drop);
    CHECK (today.grainSpraySign == ssb::SpraySign::left);
    CHECK (today.grainScanOn);
}

TEST ("engine: turning GRAIN up takes effect at once")
{
    Rig rig;
    rig.add ("a", dc (0.5f, 5), [] (auto& s) { cloud (s, 1); });
    rig.commit();
    rig.press ("a");
    rig.render (0.3);
    std::vector<ssb::GrainView> grains;
    rig.engine.readGrains (grains, 1000);
    CHECK (grains.size() == 4);   // the note's; the next are half a second off
    rig.add ("a", dc (0.5f, 5), [] (auto& s) { cloud (s, 40); });
    rig.commit();
    rig.render (0.3);
    rig.engine.readGrains (grains, 1000);
    CHECK_NEAR ((double) grains.size(), 0.3 * 40 * 2 * 2, 4.0);
}

TEST ("engine: PITCH reaches the grains that start after it turns")
{
    Rig rig;
    rig.add ("a", sine (440, 4), [] (auto& s) { cloud (s, 20); });
    rig.commit();
    rig.press ("a");
    rig.render (0.4);
    CHECK_NEAR (rig.hz (0.1, 0.4), 440.0, 6.0);
    rig.add ("a", sine (440, 4), [] (auto& s) { cloud (s, 20); s.pitch = 12; });
    rig.commit();
    rig.render (0.4);
    CHECK_NEAR (rig.hz (0.1, 0.4), 880.0, 12.0);
}

TEST ("engine: turning GRAIN POS while a cloud sounds moves it")
{
    Rig rig;
    rig.add ("a", sweep(), [] (auto& s) { cloud (s, 15); s.grainPos = 0.1f; });
    rig.commit();
    rig.press ("a");
    rig.render (0.5);
    CHECK_NEAR (rig.hz (0.15, 0.45), 252.0, 30.0);
    rig.add ("a", sweep(), [] (auto& s) { cloud (s, 15); s.grainPos = 0.9f; });
    rig.commit();   // the page's knob, as the next performance
    rig.render (0.5);
    CHECK_NEAR (rig.hz (0.15, 0.45), 1589.0, 120.0);
}

// ------------------------------------------------------------------------------- Granulator III's additions

namespace
{
/** A ramp from 0 up to 1 across the sample: what a grain reads says where it reads. */
ssb::SamplePtr ramp (double seconds)
{
    auto s = std::make_shared<ssb::Sample>();
    s->rate = rate;
    const auto n = (size_t) (seconds * rate);
    s->channels.assign (1, std::vector<float> (n));
    for (size_t i = 0; i < n; ++i)
        s->channels[0][i] = (float) i / (float) n;
    return s;
}

std::vector<ssb::GrainView> reported (Rig& rig)
{
    std::vector<ssb::GrainView> grains;
    rig.engine.readGrains (grains, 10000);
    return grains;
}
} // namespace

TEST ("engine: SKEW leans CLASSIC's grains early or late (Granulator III's SHAPE)")
{
    // a constant through the two overlapping windows; a grain starts every half period (GRAIN 4 Hz: 125 ms)
    auto lean = [] (float skew)
    {
        Rig rig;
        rig.add ("a", dc (1, 4), [skew] (auto& s) { cloud (s, 4); s.grainSkew = skew; });
        rig.commit();
        rig.press ("a");
        rig.render (1.0);
        double early = 0, late = 0;
        for (int k = 1; k < 7; ++k)
        {
            const double t0 = k * 0.125;
            early += rig.rms (t0 + 0.002, t0 + 0.02);
            late += rig.rms (t0 + 0.105, t0 + 0.123);
        }
        return early / late;
    };
    CHECK (lean (0.0f) > 3);               // a sharp attack, then it dies away
    CHECK_NEAR (lean (0.5f), 1.0, 0.02);   // the window as it was: symmetric
    CHECK (lean (1.0f) < 1.0 / 3);         // it swells to an abrupt end
}

TEST ("engine: LOOP plays a segment one grain long, then the next from POS; REVERSE plays them backwards")
{
    auto play = [] (float reverse, float xfade)
    {
        Rig rig;
        rig.add ("a", ramp (2), [reverse, xfade] (auto& s)
        {
            cloud (s, 4);
            s.grainMode = ssb::GrainMode::loop;
            s.grainPos = 0.25f;
            s.grainReverse = reverse;
            s.grainSkew = xfade;
        });
        rig.commit();
        rig.press ("a");
        rig.render (1.0);
        return rig.left;
    };
    // 250 ms segments from half a second into the 2 s ramp: 0.25 rising to 0.375, over and over (the voice's own
    // level aside: `g` measures it at the first segment's start)
    const auto at = [] (const std::vector<float>& x, double t) { return (double) x[(size_t) (t * rate)]; };
    const auto fwd = play (0, 0);
    const double g = at (fwd, 0.01) / (0.25 + 0.01 / 2);
    CHECK_NEAR (at (fwd, 0.10) / g, 0.25 + 0.10 / 2, 0.001);
    CHECK_NEAR (at (fwd, 0.30) / g, 0.25 + 0.05 / 2, 0.001);   // the second segment, from POS again
    CHECK (periodicity (fwd, 0.1, 0.9, 0.25) > 0.999);
    // backwards: from 0.375 down to 0.25
    const auto back = play (1, 0);
    CHECK_NEAR (at (back, 0.05) / g, 0.375 - 0.05 / 2, 0.001);
    CHECK_NEAR (at (back, 0.30) / g, 0.375 - 0.05 / 2, 0.001);
    // XFADE: each segment fades into the next, so nothing jumps back the 0.125 a hard loop does
    const auto faded = play (0, 1);
    double jump = 0, hard = 0;
    for (size_t i = (size_t) (0.1 * rate); i < (size_t) (0.9 * rate); ++i)
    {
        jump = std::max (jump, (double) std::abs (faded[i] - faded[i - 4]));   // (the voice filter blurs a step)
        hard = std::max (hard, (double) std::abs (fwd[i] - fwd[i - 4]));
    }
    CHECK (hard > 0.1 * g);
    CHECK (jump < 0.001);
}

TEST ("engine: CLOUD layers DENSITY grains a side, the i-th 1 + √i grains long, starting staggered")
{
    Rig rig;
    rig.add ("a", dc (1, 4), [] (auto& s)
    {
        cloud (s, 10);
        s.grainMode = ssb::GrainMode::cloud;
        s.grainDensity = 4;
    });
    rig.commit();
    rig.press ("a");
    rig.render (1.0);
    const auto grains = reported (rig);
    std::set<long> lengths;
    double firstLongest = 1e9;
    for (const auto& g : grains)
    {
        lengths.insert (std::lround (g.dur * 10000));
        if (std::lround (g.dur * 10000) == 2732) firstLongest = std::min (firstLongest, g.when);
    }
    CHECK ((lengths == std::set<long> { 1000, 2000, 2414, 2732 }));   // 100 ms × 1, 2, 1 + √2, 1 + √3
    CHECK_NEAR (firstLongest, 3.0 / 4 * 0.2732, 0.002);               // a quarter of its window still to run
    CHECK (rig.rms (0.5, 1.0) > 0.5);
}

TEST ("engine: VARIATION starts grains later and changes their level; DETUNE and N<RND pitch them")
{
    {
        Rig rig;
        rig.add ("a", sine (440, 4), [] (auto& s)
        {
            cloud (s, 20);
            s.grainPos = 0.25f;
            s.grainVariation = 1;
            s.grainVarPos = 500;
            s.grainVarVol = 12;
        });
        rig.commit();
        rig.press ("a");
        rig.render (1.0);
        double lo = 1e9, hi = 0, quietest = 1;
        for (const auto& g : reported (rig))
        {
            lo = std::min (lo, (double) g.pos);
            hi = std::max (hi, (double) g.pos);
            quietest = std::min (quietest, (double) g.gain);
        }
        CHECK (lo >= 1.0 - 1e-4);              // never before POS (a quarter of 4 s)
        CHECK (hi <= 1.5 + 1e-4 && hi > 1.4);  // up to V.POS after it
        CHECK (quietest < 0.3);                // down to −21 dB
    }
    {
        Rig rig;
        rig.add ("a", sine (440, 4), [] (auto& s) { cloud (s, 10); s.grainDetune = 12; });
        rig.commit();
        rig.press ("a");
        rig.render (0.5);
        for (const auto& g : reported (rig))
            CHECK_NEAR (g.rate, g.stream ? 2.0 : 0.5, 1e-4);   // left an octave down, right an octave up
        CHECK_NEAR (rig.hz (0.1, 0.45), 220.0, 3.0);
    }
    {
        Rig rig;
        rig.add ("a", sine (440, 4), [] (auto& s) { cloud (s, 10); s.grainNoteRnd = 12; });
        rig.commit();
        rig.press ("a");
        rig.render (0.5);
        const auto grains = reported (rig);
        CHECK (! grains.empty());
        for (const auto& g : grains)
        {
            CHECK_NEAR (g.rate, grains[0].rate, 1e-6);   // one pitch for the whole note
            CHECK (g.rate >= 0.5 - 1e-6 && g.rate <= 2.0 + 1e-6);
        }
    }
}

TEST ("engine: S.LOOP starts SCAN over at its distance; S.KEY makes it faster for higher notes")
{
    // where grains start, against when: SCAN from POS 0 over a quarter of the 4 s sample
    auto play = [] (bool loop, bool key, int note)
    {
        Rig rig;
        rig.add ("a", sine (440, 4), [loop, key] (auto& s)
        {
            cloud (s, 20);
            s.rootNote = 60;
            s.grainFreqKey = 0;
            s.grainTuneKey = 0;
            s.grainPos = 0;
            s.grainScanOn = true;
            s.grainScanDist = 0.25f;
            s.grainScanLoop = loop;
            s.grainScanKey = key;
        });
        rig.set ("play", true);
        rig.set ("playable", "a");
        rig.commit();
        rig.render (1.6, { on (0.0, note) });
        return reported (rig);
    };
    auto at = [] (const std::vector<ssb::GrainView>& grains, double when)
    {
        double best = 1e9, pos = -1;
        for (const auto& g : grains)
            if (std::abs (g.when - when) < best) { best = std::abs (g.when - when); pos = g.pos; }
        return pos;
    };
    const auto stops = play (false, false, 60);
    CHECK_NEAR (at (stops, 0.5), 0.5, 0.03);
    CHECK_NEAR (at (stops, 1.5), 1.0, 0.03);   // it went its 1 s and stopped
    const auto loops = play (true, false, 60);
    CHECK_NEAR (at (loops, 1.5), 0.5, 0.03);   // and round again
    const auto keyed = play (false, true, 72);
    CHECK_NEAR (at (keyed, 0.25), 0.5, 0.03);  // an octave up: twice as fast
}

TEST ("engine: the matrix reaches SKEW, VARIATION and DETUNE; FILTER ENV is a source")
{
    using ssb::ModDest;
    using ssb::ModSource;
    auto play = [] (float velocity, double seconds, std::function<void (ssb::Settings&)> tweak)
    {
        auto rig = std::make_unique<Rig>();
        rig->add ("a", sine (440, 4), [&] (auto& s) { cloud (s, 10); s.grainPos = 0.25f; tweak (s); });
        rig->commit();
        rig->press ("a", velocity);
        rig->render (seconds);
        return rig;
    };
    {
        // velocity 0.5 → DETUNE at 12 st: 6 st each way
        auto rig = play (0.5f, 0.5, [] (auto& s) { s.mod.routes.push_back ({ ModSource::velocity, ModDest::grainDetune, 1.0f }); });
        const auto grains = reported (*rig);
        CHECK (! grains.empty());
        for (const auto& g : grains)
            CHECK_NEAR (g.rate, g.stream ? std::sqrt (2.0) : std::sqrt (0.5), 1e-3);
    }
    {
        // VARIATION's knob at 0, all of it from velocity
        auto rig = play (1.0f, 1.0, [] (auto& s)
        {
            s.grainVarPos = 500;
            s.grainVarVol = 12;
            s.mod.routes.push_back ({ ModSource::velocity, ModDest::grainVar, 1.0f });
        });
        double hi = 0, quietest = 1;
        for (const auto& g : reported (*rig))
        {
            hi = std::max (hi, (double) g.pos);
            quietest = std::min (quietest, (double) g.gain);
        }
        CHECK (hi > 1.4 && hi <= 1.5 + 1e-4);
        CHECK (quietest < 0.3);
    }
    {
        // SKEW at 0.5 less a whole route's 0.5: a sharp attack, then it dies away
        auto rig = std::make_unique<Rig>();
        rig->add ("a", dc (1, 4), [] (auto& s)
        {
            cloud (s, 4);
            s.mod.routes.push_back ({ ModSource::velocity, ModDest::grainSkew, -1.0f });
        });
        rig->commit();
        rig->press ("a");
        rig->render (1.0);
        double early = 0, late = 0;
        for (int k = 1; k < 7; ++k)
        {
            const double t0 = k * 0.125;
            early += rig->rms (t0 + 0.002, t0 + 0.02);
            late += rig->rms (t0 + 0.105, t0 + 0.123);
        }
        CHECK (early / late > 3);
    }
    {
        // FILTER ENV → DETUNE: up to 12 st as it peaks, settling at SUSTAIN's half
        auto rig = play (1.0f, 0.6, [] (auto& s)
        {
            s.fAttack = 0.001f;
            s.fDecay = 0.2f;
            s.fSustain = 0.5f;
            s.mod.routes.push_back ({ ModSource::fenv, ModDest::grainDetune, 1.0f });
        });
        double early = 0;
        int late = 0;
        for (const auto& g : reported (*rig))
        {
            if (! g.stream) continue;
            if (g.when > 0.02 && g.when < 0.1) early = std::max (early, (double) g.rate);
            if (g.when > 0.3)
            {
                CHECK_NEAR (g.rate, std::sqrt (2.0), 2e-3);
                ++late;
            }
        }
        CHECK (early > 1.8);
        CHECK (late > 0);
    }
}

TEST ("engine: KEY and RANDOM are matrix sources; SCAN SPEED scales SCAN, backwards below -100 %")
{
    using ssb::ModDest;
    using ssb::ModSource;
    // notes played on a sine pad (ROOT C4), the grains' starts reported
    auto play = [] (int note, std::function<void (ssb::Settings&)> tweak)
    {
        Rig rig;
        rig.add ("a", sine (440, 4), [&] (auto& s)
        {
            cloud (s, 20);
            s.rootNote = 60;
            s.grainFreqKey = 0;
            s.grainTuneKey = 0;
            s.grainPos = 0;
            tweak (s);
        });
        rig.set ("play", true);
        rig.set ("playable", "a");
        rig.commit();
        rig.render (0.6, { on (0.0, note, 127) });
        return reported (rig);
    };
    // KEY: an octave above ROOT is 1; half of DETUNE's 12 st
    for (const auto& g : play (72, [] (auto& s) { s.mod.routes.push_back ({ ModSource::key, ModDest::grainDetune, 0.5f }); }))
        CHECK_NEAR (g.rate, g.stream ? std::sqrt (2.0) : std::sqrt (0.5), 1e-3);
    // RANDOM: one draw a note, -1..1 (two notes, one after the other)
    {
        Rig rig;
        rig.add ("a", sine (440, 4), [] (auto& s)
        {
            cloud (s, 20);
            s.grainTuneKey = 0;
            s.mod.routes.push_back ({ ModSource::random, ModDest::grainDetune, 1.0f });
        });
        rig.set ("play", true);
        rig.set ("playable", "a");
        rig.commit();
        rig.render (0.8, { on (0.0, 60), off (0.3, 60), on (0.4, 60) });
        std::set<long> first, second;
        for (const auto& g : reported (rig))
        {
            if (! g.stream) continue;
            CHECK (g.rate >= 0.5 - 1e-6 && g.rate <= 2.0 + 1e-6);
            if (g.when < 0.28) first.insert (std::lround (g.rate * 1e5));
            if (g.when > 0.45) second.insert (std::lround (g.rate * 1e5));
        }
        CHECK (first.size() == 1 && second.size() == 1);
        CHECK (first != second);
    }
    // SCAN SPEED: velocity 1 × 50 % = twice as fast; -100 % (× -1) runs it backwards, round from the end with S.LOOP
    auto at = [] (const std::vector<ssb::GrainView>& grains, double when)
    {
        double best = 1e9, pos = -1;
        for (const auto& g : grains)
            if (std::abs (g.when - when) < best) { best = std::abs (g.when - when); pos = g.pos; }
        return pos;
    };
    auto scan = [] (ssb::Settings& s, bool loop)
    {
        s.grainScanOn = true;
        s.grainScanDist = 0.25f;
        s.grainScanLoop = loop;
    };
    const auto fast = play (60, [&] (auto& s) { scan (s, false); s.mod.routes.push_back ({ ModSource::velocity, ModDest::grainScan, 0.5f }); });
    CHECK_NEAR (at (fast, 0.25), 0.5, 0.03);
    const auto back = play (60, [&] (auto& s) { scan (s, true); s.mod.routes.push_back ({ ModSource::velocity, ModDest::grainScan, -1.0f }); });
    CHECK_NEAR (at (back, 0.25), 0.75, 0.03);
}

TEST ("engine: Granulator III's LFO: STEREO, PHASE, QUANT, RAND, RATE / AMOUNT routes and RATIO")
{
    using ssb::ModDest;
    using ssb::ModSource;
    // LFO 1 → GRAIN POS at 100 % (±half the clip), on a 4 s sine pad with grains at 20 Hz: where grains start
    // says what the LFO was, a side at a time
    auto play = [] (std::function<void (ssb::LfoDef&)> lfo, std::function<void (ssb::Settings&)> more = {}, float velocity = 1)
    {
        Rig rig;
        rig.add ("a", sine (440, 4), [&] (auto& s)
        {
            cloud (s, 20);
            s.mod.lfo1 = {};
            s.mod.lfo1.rate = 1;
            lfo (s.mod.lfo1);
            s.mod.routes.push_back ({ ModSource::lfo1, ModDest::grainPos, 1.0f });
            if (more) more (s);
        });
        rig.commit();
        rig.press ("a", velocity);
        rig.render (1.0);
        return reported (rig);
    };
    // the LFO's value for a grain: its offset from POS (2 s) over half the clip
    auto lfoOf = [] (const ssb::GrainView& g) { return (g.pos - 2.0) / 2.0; };
    auto near = [] (const std::vector<ssb::GrainView>& grains, int stream, double when)
    {
        const ssb::GrainView* best = nullptr;
        for (const auto& g : grains)
            if (g.stream == stream && (! best || std::abs (g.when - when) < std::abs (best->when - when))) best = &g;
        return best;
    };
    {
        // sine, 1 Hz; STEREO 180°: the left a quarter cycle ahead, the right a quarter behind -- opposite
        const auto grains = play ([] (auto& l) { l.stereo = 180; });
        CHECK_NEAR (lfoOf (*near (grains, 0, 0.0)), 1.0, 0.03);
        CHECK_NEAR (lfoOf (*near (grains, 1, 0.0)), -1.0, 0.03);
        CHECK_NEAR (lfoOf (*near (grains, 0, 0.5)), -1.0, 0.03);
        CHECK_NEAR (lfoOf (*near (grains, 1, 0.5)), 1.0, 0.03);
        CHECK_NEAR (lfoOf (*near (grains, 0, 0.25)), 0.0, 0.03);
    }
    {
        // PHASE 90°: the note starts at the top; STEREO 0: the sides together
        const auto grains = play ([] (auto& l) { l.phase = 90; });
        CHECK_NEAR (lfoOf (*near (grains, 0, 0.0)), 1.0, 0.02);
        CHECK_NEAR (lfoOf (*near (grains, 1, 0.0)), 1.0, 0.02);
        CHECK_NEAR (lfoOf (*near (grains, 0, 0.5)), -1.0, 0.03);
    }
    {
        // QUANT 50 %: steps of a half
        for (const auto& g : play ([] (auto& l) { l.quant = 0.5f; }))
        {
            const double x = lfoOf (g) * 2;
            CHECK_NEAR (x, std::round (x), 1e-3);
        }
    }
    {
        // RAND: steps four times a cycle, smoothed: it moves, never jumps, stays in range
        const auto grains = play ([] (auto& l) { l.shape = ssb::LfoShape::wander; l.rate = 2; });
        double lo = 1, hi = -1, jump = 0, last = 0;
        bool first = true;
        for (const auto& g : grains)
        {
            if (g.stream) continue;
            const double x = lfoOf (g);
            lo = std::min (lo, x);
            hi = std::max (hi, x);
            if (! first) jump = std::max (jump, std::abs (x - last));
            last = x;
            first = false;
        }
        CHECK (hi - lo > 0.2);
        CHECK (lo >= -1.0 - 1e-6 && hi <= 1.0 + 1e-6);
        CHECK (jump < 0.6);
    }
    {
        // RATE: velocity 1 → +12 st (a third of 36) doubles it: the top at 1/8 s
        const auto grains = play ([] (auto&) {}, [] (auto& s) { s.mod.routes.push_back ({ ModSource::velocity, ModDest::lfo1Rate, 1.0f / 3 }); });
        CHECK_NEAR (lfoOf (*near (grains, 0, 0.125)), 1.0, 0.04);
        CHECK_NEAR (lfoOf (*near (grains, 0, 0.25)), 0.0, 0.05);
    }
    {
        // AMOUNT 0, all of it from velocity 0.5: half the swing
        const auto grains = play ([] (auto& l) { l.amount = 0; },
                                  [] (auto& s) { s.mod.routes.push_back ({ ModSource::velocity, ModDest::lfo1Amt, 1.0f }); }, 0.5f);
        CHECK_NEAR (lfoOf (*near (grains, 0, 0.25)), 0.5, 0.03);
        // and an LFO can't drive its own amount
        const auto self = play ([] (auto& l) { l.amount = 0; },
                                [] (auto& s) { s.mod.routes.push_back ({ ModSource::lfo1, ModDest::lfo1Amt, 1.0f }); });
        for (const auto& g : self) CHECK_NEAR (lfoOf (g), 0.0, 1e-3);
    }
    {
        // RATIO 1: middle C at ROOT, an octave up for a note an octave up -- as a tremolo on a constant
        auto hz = [] (int note)
        {
            Rig rig;
            rig.add ("a", dc (1, 4), [] (auto& s)
            {
                s.rootNote = 60;
                s.mod.lfo1 = {};
                s.mod.lfo1.ratioMode = true;
                s.mod.routes.push_back ({ ModSource::lfo1, ModDest::volume, -1.0f });
            });
            rig.set ("play", true);
            rig.set ("playable", "a");
            rig.commit();
            rig.render (0.5, { on (0.0, note, 127) });
            // rising crossings of the swing about its mean, 0.1 .. 0.4 s
            const auto a = (size_t) (0.1 * rate), b = (size_t) (0.4 * rate);
            double mean = 0;
            for (auto i = a; i < b; ++i) mean += rig.left[i];
            mean /= (double) (b - a);
            int n = 0;
            double first = -1, last = -1;
            for (auto i = a + 1; i < b; ++i)
                if (rig.left[i - 1] <= mean && rig.left[i] > mean)
                {
                    const double t = (double) i / rate;
                    if (first < 0) first = t;
                    last = t;
                    ++n;
                }
            return n > 1 ? (n - 1) / (last - first) : 0.0;
        };
        CHECK_NEAR (hz (60), 261.63, 3.0);
        CHECK_NEAR (hz (72), 523.25, 6.0);
    }
}

TEST ("engine: Granulator III's filter: its types, WIDTH, its NOTCH, F.KEY and a STEREO LFO on the cutoff")
{
    using ssb::ModDest;
    using ssb::ModSource;
    // a sine through the filter, its level against the same with the filter wide open (LP 12 at 20 kHz)
    auto level = [] (double hz, const char* type, float cutoff, std::function<void (ssb::Settings&)> more = {}, int note = 60)
    {
        auto play = [&] (const char* t, float c, bool right = false)
        {
            Rig rig;
            rig.add ("a", sine (hz, 2), [&] (auto& s)
            {
                s.rootNote = 60;
                s.resonance = 1;
                s.svfType = 0;
                static const char* names[] { "lp12", "lp24", "lphp", "lpnotch", "notch", "notch2", "hpnotch", "hp12", "hp24" };
                for (uint8_t i = 0; i < 9; ++i) if (juce::String (t) == names[i]) s.svfType = (uint8_t) (i + 1);
                s.cutoff = c;
                if (more) more (s);
            });
            rig.set ("play", true);
            rig.set ("playable", "a");
            rig.commit();
            rig.render (1.0, { on (0.0, note, 127) });
            double sum = 0;
            const auto& x = right ? rig.right : rig.left;
            for (auto i = (size_t) (0.5 * rate); i < (size_t) (0.9 * rate); ++i) sum += (double) x[i] * x[i];
            return std::sqrt (sum / (0.4 * rate));
        };
        return play (type, cutoff) / play ("lp12", 20000);
    };
    const auto db = [] (double g) { return 20 * std::log10 (g); };
    // LP 12 / LP 24 at 1 kHz: 12 / 24 dB an octave above (the trapezoidal 2-pole's: at 8 kHz -37.7 dB, not -36)
    CHECK_NEAR (db (level (100, "lp12", 1000)), 0.0, 0.3);
    CHECK_NEAR (db (level (8000, "lp12", 1000)), -37.7, 0.5);
    CHECK_NEAR (db (level (8000, "lp24", 1000)), -75.4, 1.5);
    // HP 12 at 1 kHz
    CHECK_NEAR (db (level (125, "hp12", 1000)), -36.0, 2.5);
    CHECK_NEAR (db (level (8000, "hp12", 1000)), 0.0, 0.3);
    // NOTCH at Q 1: the textbook notch (deep at the cutoff); at Q 0.707 Granulator III's lows sit 4.6 dB down
    CHECK (db (level (1000, "notch", 1000)) < -30);
    CHECK_NEAR (db (level (40, "notch", 1000, [] (auto& s) { s.resonance = 0.707f; })), -4.6, 0.4);
    // LP+HP, WIDTH -12: a band from half the cutoff to the cutoff
    CHECK (level (700, "lphp", 1000) > 4 * level (100, "lphp", 1000));
    CHECK (level (700, "lphp", 1000) > 4 * level (8000, "lphp", 1000));
    // F.KEY: an octave up moves the cutoff an octave (T<KEY doesn't matter here: tape plays the sine an octave up too,
    // so compare the same 4 kHz through a 1 kHz LP 24 with and without it)
    const double keyed = level (2000, "lp24", 1000, [] (auto& s) { s.filterKey = 1; }, 72);
    const double fixed = level (2000, "lp24", 1000, [] (auto&) {}, 72);
    CHECK (db (keyed / fixed) > 20);
    // a STEREO LFO on the cutoff: the sides differ
    Rig rig;
    rig.add ("a", sine (1000, 2), [] (auto& s)
    {
        s.svfType = 2;   // LP 24
        s.cutoff = 1000;
        s.mod.lfo1 = {};
        s.mod.lfo1.rate = 1;
        s.mod.lfo1.stereo = 180;
        s.mod.routes.push_back ({ ModSource::lfo1, ModDest::cutoff, 0.4f });
    });
    rig.commit();
    rig.press ("a");
    rig.render (0.3);
    double l = 0, r = 0;
    for (auto i = (size_t) (0.02 * rate); i < (size_t) (0.1 * rate); ++i) { l += rig.left[i] * rig.left[i]; r += rig.right[i] * rig.right[i]; }
    CHECK (l > 10 * r);   // left's cutoff two octaves up, right's two down
}

TEST ("engine: KEY on the ADSR runs it faster for higher notes; K>VOL is dB an octave")
{
    // a constant through a 1 s attack: its level a quarter second in, at ROOT and an octave up
    auto at = [] (int note, std::function<void (ssb::Settings&)> tweak)
    {
        Rig rig;
        rig.add ("a", dc (1, 4), [&] (auto& s)
        {
            s.rootNote = 60;
            s.attack = 1;
            s.sustain = 1;
            tweak (s);
        });
        rig.set ("play", true);
        rig.set ("playable", "a");
        rig.commit();
        rig.render (1.5, { on (0.0, note, 127) });
        return std::vector<double> { rig.rms (0.24, 0.26), rig.rms (1.3, 1.4) };
    };
    const auto root = at (60, [] (auto& s) { s.envKey = 1; });
    const auto up = at (72, [] (auto& s) { s.envKey = 1; });
    CHECK_NEAR (up[0] / root[0], 2.0, 0.05);            // twice as far through its (halved) attack
    const auto loud = at (72, [] (auto& s) { s.volKey = 3; });
    const auto flat = at (72, [] (auto&) {});
    CHECK_NEAR (20 * std::log10 (loud[1] / flat[1]), 3.0, 0.05);
}

TEST ("engine: a note held while another patch is chosen still ends -- whether MONO changed under it or not")
{
    auto sounding = [] (Rig& rig) { return rig.engine.activeVoices(); };
    for (const bool fromMono : { true, false })
    {
        Rig rig;
        rig.add ("a", sine (440, 4), [] (auto& s) { s.release = 0.01f; });
        rig.add ("b", sine (330, 4), [] (auto& s) { s.release = 0.01f; });
        rig.set ("play", true);
        rig.set ("playable", "a");
        rig.set ("mono", fromMono);
        rig.commit();
        rig.render (0.2, { on (0.0, 60) });
        CHECK (sounding (rig) == 1);
        // the other patch, with the other MONO, while the key is still down
        rig.set ("playable", "b");
        rig.set ("mono", ! fromMono);
        rig.commit();
        rig.render (0.3, { off (0.05, 60) });
        CHECK (sounding (rig) == 0);
        // and the new patch plays and ends as usual
        rig.render (0.3, { on (0.0, 62), off (0.1, 62) });
        CHECK (sounding (rig) == 0);
        CHECK (rig.rms (0.0, 0.1) > 0.01);
    }
}

TEST ("engine: HOLD latches released keys until a note comes with none down; notes played over held keys join in")
{
    auto sounding = [] (Rig& rig) { return rig.engine.activeVoices(); };
    Rig rig;
    rig.add ("a", sine (440, 4), [] (auto& s) { s.release = 0.01f; });
    rig.set ("play", true);
    rig.set ("playable", "a");
    rig.set ("hold", true);
    rig.commit();
    // C and E together, both let go: both keep sounding
    rig.render (0.3, { on (0.0, 60), on (0.01, 64), off (0.1, 60), off (0.1, 64) });
    CHECK (sounding (rig) == 2);
    // G with no key down: the chord goes, G sounds
    rig.render (0.3, { on (0.0, 67) });
    CHECK (sounding (rig) == 1);
    // A while G is still down: it joins; both let go, both stay
    rig.render (0.3, { on (0.0, 69), off (0.1, 67), off (0.1, 69) });
    CHECK (sounding (rig) == 2);
    // HOLD off: everything goes
    rig.set ("hold", false);
    rig.commit();
    rig.render (0.3);
    CHECK (sounding (rig) == 0);
}

namespace
{
/** MPE messages on a channel (0-15) */
ssb::MidiEvent onCh (double t, int ch, int note, int vel = 100) { return { (int) (t * rate), (uint8_t) (0x90 | ch), (uint8_t) note, (uint8_t) vel }; }
ssb::MidiEvent offCh (double t, int ch, int note) { return { (int) (t * rate), (uint8_t) (0x80 | ch), (uint8_t) note, 0 }; }
/** a bend of `semis` at `range` semitones full scale */
ssb::MidiEvent bendCh (double t, int ch, double semis, double range)
{
    const int raw = 8192 + (int) std::lround (semis / range * (semis >= 0 ? 8191 : 8192));
    return { (int) (t * rate), (uint8_t) (0xe0 | ch), (uint8_t) (raw & 127), (uint8_t) (raw >> 7) };
}
ssb::MidiEvent ccCh (double t, int ch, int cc, int value) { return { (int) (t * rate), (uint8_t) (0xb0 | ch), (uint8_t) cc, (uint8_t) value }; }
/** RPN `number` = `value` (coarse) on a channel, as controllers send it */
std::vector<ssb::MidiEvent> rpnCh (double t, int ch, int number, int value)
{
    return { ccCh (t, ch, 101, 0), ccCh (t, ch, 100, number), ccCh (t, ch, 6, value) };
}
double level (const Rig& rig, double from, double to, double hz)
{
    const auto a = (size_t) (from * rate), b = std::min (rig.left.size(), (size_t) (to * rate));
    double re = 0, im = 0;
    for (size_t i = a; i < b; ++i)
    {
        const double w = 0.5 - 0.5 * std::cos (2 * ssb::dsp::pi * (double) (i - a) / (double) (b - a));
        re += w * rig.left[i] * std::cos (2 * ssb::dsp::pi * hz * (double) i / rate);
        im += w * rig.left[i] * std::sin (2 * ssb::dsp::pi * hz * (double) i / rate);
    }
    return std::sqrt (re * re + im * im) / (double) (b - a);
}
void mpeRig (Rig& rig, float release = 0.01f)
{
    rig.add ("a", sine (440, 8), [release] (auto& s) { s.rootNote = 69; s.release = release; });
    rig.set ("play", true);
    rig.set ("playable", "a");
    rig.set ("mpe", true);
    rig.commit();
}
constexpr double as4 = 466.164, b4 = 493.883, d5 = 587.330, f4 = 349.228;
}

TEST ("engine: MPE bends each note on its own channel; channel 1 bends them all")
{
    Rig rig;
    mpeRig (rig);
    // A4 on channel 2, E5 on channel 3: only channel 2 bends (+2 at the default ±48)
    rig.render (1.0, { onCh (0.0, 1, 69), onCh (0.0, 2, 76), bendCh (0.2, 1, 2, 48) });
    CHECK_NEAR (rig.peakCents (0.3, 0.9, b4), 0.0, 1.0);
    CHECK_NEAR (rig.peakCents (0.3, 0.9, e5), 0.0, 1.0);
    CHECK (level (rig, 0.3, 0.9, b4) > 20 * level (rig, 0.3, 0.9, a4));
    // the master channel bends every note, by the sound's own BEND range (2)
    rig.render (0.8, { bendCh (0.0, 0, 2, 2) });
    CHECK_NEAR (rig.peakCents (0.2, 0.7, cs5), 0.0, 1.0);          // A4 +2 +2
    CHECK_NEAR (rig.peakCents (0.2, 0.7, 739.989), 0.0, 1.0);       // E5 +2 (F#5)
}

TEST ("engine: MPE takes a device's per-note bend range (RPN 0) and its zones (MCM)")
{
    Rig rig;
    mpeRig (rig);
    // the device says ±24: the same bend message goes half as far
    auto events = rpnCh (0.0, 1, 0, 24);
    events.push_back (onCh (0.01, 1, 69));
    events.push_back (bendCh (0.1, 1, 2, 48));   // 1/24 of full scale: a semitone at ±24
    rig.render (0.8, events);
    CHECK_NEAR (rig.peakCents (0.3, 0.7, as4), 0.0, 1.5);
    rig.render (0.2, { offCh (0.0, 1, 69), bendCh (0.0, 1, 0, 48) });

    // an upper zone of 15: channel 16 is the master, 1-15 the notes
    Rig up;
    mpeRig (up);
    auto mcm = rpnCh (0.0, 15, 6, 15);
    mcm.push_back (onCh (0.01, 0, 69));
    mcm.push_back (onCh (0.01, 4, 76));
    mcm.push_back (bendCh (0.1, 0, 2, 48));
    up.render (0.8, mcm);
    CHECK (level (up, 0.3, 0.7, b4) > 20 * level (up, 0.3, 0.7, a4));
    CHECK_NEAR (up.peakCents (0.3, 0.7, e5), 0.0, 1.0);
    up.render (0.8, { bendCh (0.0, 15, 2, 2) });   // the upper master bends both
    CHECK_NEAR (up.peakCents (0.2, 0.7, cs5), 0.0, 1.0);
    CHECK_NEAR (up.peakCents (0.2, 0.7, 739.989), 0.0, 1.0);
}

TEST ("engine: MPE pressure and timbre are per note")
{
    // a global route from each that ducks the volume: only the note whose channel moves goes quiet
    for (const auto* source : { "aftertouch", "timbre" })
    {
        Rig rig;
        rig.add ("a", sine (440, 8), [] (auto& s) { s.rootNote = 69; s.release = 0.01f; });
        rig.set ("play", true);
        rig.set ("playable", "a");
        rig.set ("mpe", true);
        auto* mod = new juce::DynamicObject();
        juce::Array<juce::var> routes;
        auto* r = new juce::DynamicObject();
        r->setProperty ("source", source);
        r->setProperty ("dest", "volume");
        r->setProperty ("amount", -1.0);
        routes.add (juce::var (r));
        mod->setProperty ("routes", routes);
        rig.set ("mod", juce::var (mod));
        rig.commit();
        const bool pressure = std::string (source) == "aftertouch";
        // A4 on channel 2 moves (pressure, or CC74), E5 on channel 3 doesn't
        const ssb::MidiEvent move = pressure ? ssb::MidiEvent { (int) (0.1 * rate), 0xd1, 127, 0 } : ccCh (0.1, 1, 74, 127);
        auto events = std::vector<ssb::MidiEvent> { onCh (0.0, 1, 69), onCh (0.0, 2, 76), move };
        if (! pressure) events.insert (events.begin(), { ccCh (0.0, 1, 74, 0), ccCh (0.0, 2, 74, 0) });
        rig.render (0.6, events);
        const double moved = level (rig, 0.25, 0.55, a4), still = level (rig, 0.25, 0.55, e5);
        CHECK (moved < 0.25 * still);
        CHECK (still > 0.05);
    }
}

TEST ("engine: a note still releasing keeps its bend when a new note takes its MPE channel")
{
    Rig rig;
    mpeRig (rig, 1.5f);
    rig.render (1.0, {
        bendCh (0.0, 1, 2, 48), onCh (0.0, 1, 69),   // B4 (A4 +2)
        offCh (0.3, 1, 69),                          // releasing for 1.5 s
        bendCh (0.35, 1, 0, 48), onCh (0.35, 1, 60), // a new note on the channel, unbent (C4)
        bendCh (0.4, 1, 5, 48),                      // ...that slides up to F4
    });
    CHECK_NEAR (rig.peakCents (0.5, 0.95, f4), 0.0, 1.5);
    // the old note doesn't follow the new one's slide (it would be at D5), nor the reset sent before the new note-on
    // (it would drop to A4): it rings out at B4
    CHECK (level (rig, 0.5, 0.95, d5) < 0.05 * level (rig, 0.5, 0.95, f4));
    CHECK (level (rig, 0.5, 0.95, b4) > 10 * level (rig, 0.5, 0.95, a4));
    CHECK_NEAR (rig.peakCents (0.5, 0.95, b4), 0.0, 1.5);
}

TEST ("engine: readScope gives the editor a sound's voices, summed, as they play")
{
    Rig rig;
    rig.add ("a", sine (440, 4), [] (auto& s) { s.rootNote = 69; s.release = 0.01f; s.volume = 0.25f; });
    rig.add ("b", sine (440, 4));
    rig.set ("play", true);
    rig.set ("playable", "a");
    rig.commit();
    std::vector<float> got ((size_t) ssb::Engine::maxScope);
    CHECK (rig.engine.readScope (ssb::idHash ("a"), got.data(), (int) got.size()) == 0);
    rig.render (0.5, { on (0.0, 69), on (0.0, 76) });
    CHECK (rig.engine.readScope (ssb::idHash ("a"), got.data(), (int) got.size()) == 2);
    CHECK (rig.engine.readScope (ssb::idHash ("b"), got.data(), 16) == 0);
    rig.engine.readScope (ssb::idHash ("a"), got.data(), (int) got.size());
    // the tap is before the sound's VOL: the two unit sines at full level, A4 and E5 (2^(7/12) apart)
    double sum = 0;
    for (float x : got) sum += (double) x * x;
    CHECK_NEAR (std::sqrt (sum / (double) got.size()), 1.0, 0.08);
    // and it is the latest audio, in step with the output: the read lines up with the output's last samples
    const auto n = got.size();
    double xy = 0, yy = 0;
    for (size_t k = 0; k < n; ++k)
    {
        const double y = rig.left[rig.left.size() - n + k];
        xy += got[k] * y;
        yy += y * y;
    }
    CHECK (xy / std::sqrt (sum * yy) > 0.999);
    rig.render (0.2, { off (0.0, 69), off (0.0, 76) });
    CHECK (rig.engine.readScope (ssb::idHash ("a"), got.data(), (int) got.size()) == 0);
}

// ------------------------------------------------------------------ SpaceCraft's grain controls and the ring modulator

TEST ("engine: grain LENGTH sounds each grain for that share of its period, its window squeezed in, then silence")
{
    auto silentShare = [] (const Rig& rig, double from, double to)
    {
        size_t quiet = 0, n = 0;
        for (auto i = (size_t) (from * rate); i < (size_t) (to * rate); ++i, ++n)
            if (std::abs (rig.left[i]) < 0.002f) ++quiet;
        return (double) quiet / (double) n;
    };
    for (float length : { 1.0f, 0.25f })
    {
        Rig rig;
        rig.add ("a", dc (0.5f, 3), [length] (auto& s) { cloud (s, 10); s.grainLength = length; });
        rig.commit();
        rig.press ("a");
        rig.render (1.2);
        // two slots half a period apart (every 50 ms), each heard for LENGTH of its 100 ms
        CHECK_NEAR (envelopePeriod (rig.left, 0.1, 1.1), 0.05, 0.006);
        CHECK_NEAR (silentShare (rig, 0.1, 1.1), length < 1 ? 0.5 : 0.0, 0.06);
        std::vector<ssb::GrainView> grains;
        rig.engine.readGrains (grains, 1000);
        for (const auto& g : grains)
            CHECK_NEAR (g.dur, 0.1 * length, 1e-4);
    }
    // LOOP: a segment heard for its first quarter (fading out at the end of it), then silent until the next
    Rig loop;
    loop.add ("a", dc (0.5f, 3), [] (auto& s) { cloud (s, 10); s.grainMode = ssb::GrainMode::loop; s.grainSkew = 0; s.grainLength = 0.25f; });
    loop.commit();
    loop.press ("a");
    loop.render (1.2);
    CHECK_NEAR (silentShare (loop, 0.1, 1.1), 0.75, 0.06);
}

TEST ("engine: BACK reads every grain backwards from where it starts")
{
    // 1 s grains heard for half their period, so one slot at a time; a rising sweep falls when read backwards
    auto play = [] (bool back, ssb::GrainMode mode)
    {
        auto rig = std::make_unique<Rig>();
        rig->add ("a", sweep(), [back, mode] (auto& s) { cloud (s, 1); s.grainLength = 0.5f; s.grainPos = 0.5f; s.grainBackwards = back; s.grainMode = mode; });
        rig->commit();
        rig->press ("a");
        rig->render (0.5);
        std::vector<ssb::GrainView> grains;
        rig->engine.readGrains (grains, 1000);
        return std::make_pair (rig->hz (0.05, 0.15) / rig->hz (0.35, 0.45), grains);
    };
    const auto [forwards, fGrains] = play (false, ssb::GrainMode::classic);
    const auto [backwards, bGrains] = play (true, ssb::GrainMode::classic);
    CHECK (forwards < 0.8);     // pitch rising through the grain
    CHECK (backwards > 1.25);   // falling
    CHECK (! fGrains.empty() && ! bGrains.empty());
    for (const auto& g : fGrains) CHECK (! g.reverse);
    for (const auto& g : bGrains)
    {
        CHECK (g.reverse);
        CHECK_NEAR (g.pos + g.len, 1.0, 0.02);   // it reads down from POS (1 s into the 2 s sweep)
    }
    // CLOUD and LOOP report every grain reversed too
    for (auto mode : { ssb::GrainMode::cloud, ssb::GrainMode::loop })
    {
        const auto [ratio, grains] = play (true, mode);
        CHECK (! grains.empty());
        for (const auto& g : grains) CHECK (g.reverse);
        juce::ignoreUnused (ratio);
    }
}

TEST ("engine: the ring modulator multiplies by a sine: sum and difference, and at MIX 1 none of what went in")
{
    auto play = [] (float mix)
    {
        auto rig = std::make_unique<Rig>();
        rig->add ("a", sine (1000, 2), [mix] (auto& s) { s.ringMix = mix; s.ringFreq = 300; });
        rig->commit();
        rig->press ("a");
        rig->render (0.6);
        return std::array<double, 3> { level (*rig, 0.1, 0.5, 700), level (*rig, 0.1, 0.5, 1000), level (*rig, 0.1, 0.5, 1300) };
    };
    const auto full = play (1);
    CHECK_NEAR (full[0] / full[2], 1.0, 0.05);
    CHECK (full[1] < 0.02 * full[0]);
    const auto half = play (0.5f);
    CHECK_NEAR (half[1] / half[0], 2.0, 0.1);   // (1 − mix) of the input, mix / 2 in each sideband
    const auto off = play (0);
    CHECK (off[0] < 0.01 * off[1]);
    CHECK (off[2] < 0.01 * off[1]);
}

TEST ("engine: grain LENGTH / BACK and the ring modulator come from the page's JSON, in range")
{
    const auto s = ssb::settingsFromJson (juce::JSON::parse (R"({"grain": true, "grainFreq": 8, "grainLength": 0.001, "grainBackwards": true, "ringMix": 3, "ringFreq": 5})"));
    CHECK_NEAR (s.grainLength, 0.01, 1e-6);
    CHECK_NEAR (ssb::settingsFromJson (juce::JSON::parse (R"({"grain": true, "grainFreq": 8, "grainLength": 0.005})")).grainLength, 0.01, 1e-6);
    CHECK_NEAR (ssb::settingsFromJson (juce::JSON::parse (R"({"grain": true, "grainFreq": 8, "grainLength": 0.01})")).grainLength, 0.01, 1e-6);
    CHECK (s.grainBackwards);
    CHECK_NEAR (s.ringMix, 1.0, 1e-6);
    CHECK_NEAR (s.ringFreq, 20.0, 1e-6);
    const auto d = ssb::settingsFromJson (juce::JSON::parse (R"({"grain": true, "grainFreq": 8})"));
    CHECK_NEAR (d.grainLength, 1.0, 1e-6);
    CHECK (! d.grainBackwards);
    CHECK_NEAR (d.ringMix, 0.0, 1e-6);
}

TEST ("engine: LENGTH 1% -- a grain heard for 1% of its period")
{
    Rig rig;
    auto silentShare = [] (const Rig& r, double from, double to)
    {
        size_t quiet = 0, n = 0;
        for (auto i = (size_t) (from * rate); i < (size_t) (to * rate); ++i, ++n)
            if (std::abs (r.left[i]) < 0.002f) ++quiet;
        return (double) quiet / (double) n;
    };
    // CLASSIC: two slots half a period apart, each heard for 1% of its 100 ms
    rig.add ("a", dc (0.5f, 3), [] (auto& s) { cloud (s, 10); s.grainLength = 0.01f; });
    rig.commit();
    rig.press ("a");
    rig.render (1.2);
    CHECK_NEAR (silentShare (rig, 0.1, 1.1), 0.98, 0.015);
    std::vector<ssb::GrainView> grains;
    rig.engine.readGrains (grains, 1000);
    CHECK (! grains.empty());
    for (const auto& g : grains)
        CHECK_NEAR (g.dur, 0.1 * 0.01, 2e-4);
}

TEST ("engine: a UNIPOLAR route pushes one way: LFO 2 sweeps grains forward of GRAIN POS, never back")
{
    // 25 grains a second, POS 0.3 of a 2 s sweep (0.6 s); LFO 2 a 3 Hz sine into POS at 0.5 (±0.25 of the clip)
    auto play = [] (bool unipolar)
    {
        auto rig = std::make_unique<Rig>();
        rig->add ("a", sweep(), [unipolar] (auto& s)
        {
            cloud (s, 25);
            s.grainPos = 0.3f;
            s.mod.lfo2.shape = ssb::LfoShape::sine;
            s.mod.lfo2.sync = false;
            s.mod.lfo2.rate = 3.0f;
            s.mod.lfo2.amount = 1.0f;
            s.mod.routes = { { ssb::ModSource::lfo2, ssb::ModDest::grainPos, 0.5f, unipolar } };
        });
        rig->commit();
        rig->press ("a");
        rig->render (1.0);
        std::vector<ssb::GrainView> grains;
        rig->engine.readGrains (grains, 1000);
        double lo = 1e9, hi = -1e9;
        for (const auto& g : grains) { lo = std::min (lo, (double) g.pos); hi = std::max (hi, (double) g.pos); }
        return std::make_tuple (lo, hi, grains.size());
    };
    const auto [uLo, uHi, uCount] = play (true);
    CHECK (uCount > 20);
    CHECK (uLo >= 0.6 - 0.01);   // never before POS
    CHECK (uHi > 0.6 + 0.35);    // well forward of it: 0..0.25 of the clip (0..0.5 s)
    CHECK (uHi <= 0.6 + 0.5 + 0.01);
    // without the flag the same route swings both ways, as before
    const auto [bLo, bHi, bCount] = play (false);
    CHECK (bCount > 20);
    CHECK (bLo < 0.6 - 0.35);
    CHECK (bHi > 0.6 + 0.35);
}

TEST ("engine: UNIPOLAR comes from the page's JSON (absent: both ways)")
{
    const auto s = ssb::settingsFromJson (juce::JSON::parse (R"({"mod": {"routes": [
        {"source": "lfo2", "dest": "grainPos", "amount": 0.4, "unipolar": true},
        {"source": "lfo1", "dest": "cutoff", "amount": 0.2}]}})"));
    CHECK (s.mod.routes.size() == 2);
    CHECK (s.mod.routes[0].unipolar);
    CHECK_NEAR (s.mod.routes[0].amount, 0.4, 1e-6);
    CHECK (! s.mod.routes[1].unipolar);
}

TEST ("engine: a UNIPOLAR LFO into pitch only bends up")
{
    // LFO 1 a 4 Hz square into pitch at 1 (±12 st... scale): bipolar alternates above and below; unipolar, at and above
    auto play = [] (bool unipolar)
    {
        auto rig = std::make_unique<Rig>();
        rig->add ("a", sine (440, 2), [unipolar] (auto& s)
        {
            s.mod.lfo1.shape = ssb::LfoShape::square;
            s.mod.lfo1.sync = false;
            s.mod.lfo1.rate = 2.0f;
            s.mod.lfo1.amount = 1.0f;
            s.mod.routes = { { ssb::ModSource::lfo1, ssb::ModDest::pitch, 0.1f, unipolar } };
        });
        rig->commit();
        rig->press ("a");
        rig->render (1.0);
        return std::make_pair (rig->hz (0.05, 0.2), rig->hz (0.3, 0.45));   // the square's first half, then its second
    };
    const auto [uHigh, uLow] = play (true);
    const auto [bHigh, bLow] = play (false);
    CHECK (uHigh > 445.0);              // up
    CHECK_NEAR (uLow, 440.0, 3.0);      // and back to where it's set, not below
    CHECK (bHigh > 445.0);
    CHECK (bLow < 435.0);               // both ways
    CHECK_NEAR (uHigh, bHigh, 3.0);     // the same top
}

// ------------------------------------------------------------------------ SpaceCraft's options

TEST ("engine: COARSE / FINE TUNE retune the sample under PITCH / FINE")
{
    Rig rig;
    rig.add ("a", sine (440, 1), [] (auto& s) { s.tuneCoarse = 12; s.tuneFine = -100; s.pitch = 1; });
    rig.commit();
    rig.press ("a");
    rig.render (0.5);
    CHECK_NEAR (rig.hz (0.05, 0.45), 880.0, 3.0);   // +12 -1 +1 semitones
}

TEST ("engine: SYNC makes GRAIN a tempo division (its top band stays free)")
{
    Rig rig;
    rig.host.bpm = 120;
    rig.add ("a", dc (0.5f, 3), [] (auto& s) { cloud (s, 10); s.grainSync = true; s.grainBeats = 1; });
    rig.add ("b", dc (0.5f, 3), [] (auto& s) { cloud (s, 10); s.grainSync = true; s.grainBeats = 0; });
    rig.commit();
    rig.press ("a");
    rig.render (1.2);
    std::vector<ssb::GrainView> grains;
    rig.engine.readGrains (grains, 1000);
    CHECK (! grains.empty());
    for (const auto& g : grains)
        CHECK_NEAR (g.dur, 0.5, 1e-3);    // a beat at 120 bpm: 2 Hz
    rig.engine.post (ssb::Command::make (ssb::Command::Type::panic));
    rig.render (0.1);
    rig.engine.readGrains (grains, 1000);
    rig.press ("b");
    rig.render (0.5);
    grains.clear();
    rig.engine.readGrains (grains, 1000);
    CHECK (! grains.empty());
    for (const auto& g : grains)
        CHECK_NEAR (g.dur, 0.1, 1e-3);    // the top band: GRAIN's 10 Hz
}

TEST ("engine: STEREO PHASE delays the right channel by its milliseconds")
{
    Rig rig;
    rig.add ("a", sine (300, 1), [] (auto& s) { s.stereoPhase = 10; });
    rig.commit();
    rig.press ("a");
    rig.render (0.5);
    const auto lag = (size_t) (0.010 * rate);
    double err = 0, sig = 0;
    for (size_t i = (size_t) (0.1 * rate); i < (size_t) (0.4 * rate); ++i)
    {
        err += std::abs (rig.right[i] - rig.left[i - lag]);
        sig += std::abs (rig.left[i]);
    }
    CHECK (sig > 100);
    CHECK (err / sig < 0.01);
}

TEST ("engine: reverb DAMP darkens the impulse's tail, and is part of what impulses are shared under")
{
    const auto bright = ssb::dsp::makeImpulse (rate, 2, 3, 0);
    const auto dark = ssb::dsp::makeImpulse (rate, 2, 3, 1);
    const auto hf = [] (const std::vector<float>& x, size_t from, size_t to)
    {
        double d = 0, e = 0;
        for (size_t i = from + 1; i < to; ++i) { d += (x[i] - x[i - 1]) * (x[i] - x[i - 1]); e += x[i] * x[i]; }
        return d / std::max (1e-12, e);   // the share of its energy that's high
    };
    const auto n = bright[0].size();
    CHECK (hf (dark[0], n / 2, n * 3 / 4) < 0.3 * hf (bright[0], n / 2, n * 3 / 4));   // a third of the way: ~5x darker
    CHECK (hf (dark[0], n * 9 / 10, n) < 0.1 * hf (bright[0], n * 9 / 10, n));            // near the end ~16x (a one-pole keeps its coefficient's share)
    CHECK (hf (dark[0], 0, n / 50) > 0.5 * hf (bright[0], 0, n / 50));                   // while it starts bright
    CHECK (ssb::dsp::impulseKey (2, 3, 0) != ssb::dsp::impulseKey (2, 3, 1));
    CHECK (ssb::dsp::impulseKey (2, 3) == ssb::dsp::impulseKey (2, 3, 0));
}

TEST ("engine: SpaceCraft's options come from the page's JSON")
{
    const auto s = ssb::settingsFromJson (juce::JSON::parse (R"({"grain": true, "grainFreq": 8, "grainSync": true, "grainBeats": 0.5,
        "mpeGrain": true, "tuneCoarse": 40, "tuneFine": -20, "stereoPhase": 12, "reverbDamp": 0.5})"));
    CHECK (s.grainSync);
    CHECK_NEAR (s.grainBeats, 0.5, 1e-6);
    CHECK (s.mpeGrain);
    CHECK_NEAR (s.tuneCoarse, 12.0, 1e-6);   // in range
    CHECK_NEAR (s.tuneFine, -20.0, 1e-6);
    CHECK_NEAR (s.stereoPhase, 12.0, 1e-6);
    CHECK_NEAR (s.reverbDamp, 0.5, 1e-6);
    CHECK (! ssb::settingsFromJson (juce::JSON::parse ("{}")).mpeGrain);
}
