// The stars of the demo galaxy, as [sector, title, text].

export const NOTES = [
  ['', 'Start here', `
Welcome to the Solar System. This galaxy belongs to two people, so whatever you change here the other one sees at once.

## A short tour

1. Begin at [[The Sun]] and go outwards: [[Mercury]], [[Venus]], [[Earth]], [[Mars]], [[Jupiter]], [[Saturn]], [[Uranus]] and [[Neptune]].
2. Open the **Star Map** to see how everything hangs together.
3. Press Ctrl+K (or ⌘K) and type a few letters to warp to any star.

## Things to try

- [ ] Open this star in two browsers and type in both
- [ ] Follow a link to a star that does not exist yet, like [[Europa Clipper]]
- [ ] Rename a star and see its links change along
- [x] Read this list

#guide
`],

  ['The Sun', 'The Sun', `
The star in the middle. It holds about 99.8% of all the mass in the Solar System.

| | |
|---|---|
| Surface | about 5,500 °C |
| Core | about 15 million °C |
| Light to [[Earth]] | 8 minutes and 20 seconds |

The Sun sends out more than light: a stream of particles, the [[Solar wind]], flows past all the planets and blows a bubble called the [[Heliosphere]]. [[Parker Solar Probe]] flies through its outer atmosphere to find out where that wind comes from.

#star
`],
  ['The Sun', 'Solar wind', `
Charged particles that leave [[The Sun]] in all directions, usually at 300 to 800 kilometres per second. They take a few days to reach [[Earth]].

Where the wind meets a magnetic field it makes [[Auroras]]. On [[Mars]], which has no global field, it slowly carried away much of the air.

#star #physics
`],
  ['The Sun', 'Heliosphere', `
The bubble that the [[Solar wind]] blows into the space between the stars. All the planets are inside it.

Only two spacecraft have crossed its edge while still sending data: [[Voyager 1]] in August 2012 and [[Voyager 2]] in November 2018.

#star #physics
`],
  ['The Sun', 'Auroras', `
Light high in the air, made by fast particles that follow a planet's magnetic field down towards its poles.

- On [[Earth]] they mostly come from the [[Solar wind]]
- On [[Jupiter]] they never stop, and the volcanoes of [[Io]] supply many of the particles
- [[Saturn]] has them too, seen by [[Cassini]]

#physics
`],

  ['Planets', 'Mercury', `
The smallest planet and the closest to [[The Sun]]. A year takes 88 days on [[Earth]].

There is almost no air to spread the heat, so it is about 430 °C by day and −180 °C at night.

#planet/rocky
`],
  ['Planets', 'Venus', `
About as large as [[Earth]], and completely different. The thick carbon dioxide air traps so much heat that it is around 465 °C everywhere, hotter than on [[Mercury]].

It turns so slowly, and backwards, that one turn takes longer than its year. Spacecraft on their way elsewhere use it for a [[Gravity assist]].

#planet/rocky
`],
  ['Planets', 'Earth', `
Home. Water covers about 71% of the surface, and it is the only place where we know that something lives.

[[The Moon]] steadies the tilt of its axis, and its magnetic field keeps most of the [[Solar wind]] away. Where that fails a little you can see [[Auroras]].

> Look again at that dot. [[Voyager 1]] took the picture from six billion kilometres away.

#planet/rocky #life #water
`],
  ['Planets', 'Mars', `
Cold, dry and red with rust. Dry river beds and lake beds show that water once flowed here.

- **Olympus Mons** is about 22 km high, the tallest volcano we know
- It has two small moons, [[Phobos]] and Deimos
- [[Perseverance]] looks for traces of old life in a crater that used to be a lake

#planet/rocky #life #water
`],
  ['Planets', 'Jupiter', `
The giant: more than twice as heavy as all the other planets together. A day takes less than ten hours.

Its four largest moons can be seen with binoculars. Galileo found them in 1610: [[Io]], [[Europa]], [[Ganymede]] and Callisto. [[Juno]] has been in orbit since 2016.

Its gravity also keeps the [[Asteroid belt]] stirred up, and it has faint [[Rings]].

#planet/giant
`],
  ['Planets', 'Saturn', `
Famous for its [[Rings]]. On average it is less dense than water.

[[Cassini]] spent thirteen years here and changed how we think about its moons, above all [[Titan]] and [[Enceladus]].

#planet/giant
`],
  ['Planets', 'Uranus', `
It lies on its side: the axis is tilted by about 98 degrees, so each pole has some forty years of light and then forty years of darkness.

Only [[Voyager 2]] has been here, in 1986. It has thin, dark [[Rings]].

#planet/giant
`],
  ['Planets', 'Neptune', `
Found with mathematics. [[Uranus]] did not move quite as expected, so astronomers calculated where another planet had to be, and there it was in 1846.

The winds are the fastest in the Solar System, over 2,000 km per hour. Its large moon [[Triton]] goes around the wrong way. [[Voyager 2]] flew past in 1989.

#planet/giant
`],

  ['Moons', 'The Moon', `
On average 384,400 km from [[Earth]], and 3.8 cm further every year. It always shows us the same side.

Twelve people have walked on it, the first two with [[Apollo 11]].

#moon
`],
  ['Moons', 'Io', `
The most volcanic world we know. [[Jupiter]] and its neighbours [[Europa]] and [[Ganymede]] pull it in and out of shape, and the rubbing keeps its inside molten.

[[Voyager 1]] saw the first eruption in 1979.

#moon
`],
  ['Moons', 'Europa', `
A smooth shell of ice, full of cracks, with very likely a salty ocean below that holds more water than all the seas on [[Earth]].

One of the [[Ocean worlds]]. A spacecraft is on its way: [[Europa Clipper]] should arrive at [[Jupiter]] in 2030.

#moon #water #life
`],
  ['Moons', 'Ganymede', `
The largest moon of all, larger than [[Mercury]], and the only one with a magnetic field of its own. So it has [[Auroras]] too.

Goes around [[Jupiter]] once for every two turns of [[Europa]] and four of [[Io]]. Probably one of the [[Ocean worlds]].

#moon #water
`],
  ['Moons', 'Titan', `
The only moon with thick air, and the only place besides [[Earth]] with rivers, lakes and rain. Only here it rains methane, at −180 °C.

[[Cassini]] carried the lander Huygens, which came down on 14 January 2005. It is still the most distant landing ever made. The next visitor will be a flying one: [[Dragonfly]].

Below the ice of this moon of [[Saturn]] there may be water, see [[Ocean worlds]].

#moon #life
`],
  ['Moons', 'Enceladus', `
Small, white and wonderfully active. Jets of water vapour and ice shoot out of cracks near its south pole, and feed one of the [[Rings]] of [[Saturn]].

[[Cassini]] flew right through them and tasted salt and organic molecules. High on the list of [[Ocean worlds]].

#moon #water #life
`],
  ['Moons', 'Triton', `
The only large moon that circles its planet backwards. It was probably caught by [[Neptune]], and came from the [[Kuiper belt]], like [[Pluto]].

[[Voyager 2]] saw geysers on it in 1989.

#moon
`],
  ['Moons', 'Phobos', `
A lumpy moon, 22 km across, that races around [[Mars]] in less than eight hours. It comes a little closer all the time. In some tens of millions of years it will crash or break up into a ring, see [[Rings]].

#moon
`],

  ['Missions', 'Voyager 1', `
Launched on 5 September 1977. It passed [[Jupiter]] in 1979 and [[Saturn]] in 1980, and is now further away than anything else people have made.

In 2012 it left the [[Heliosphere]]. Its twin is [[Voyager 2]].

#mission
`],
  ['Missions', 'Voyager 2', `
Launched two weeks *before* [[Voyager 1]], on 20 August 1977. The only spacecraft that has visited all four giants:

1. [[Jupiter]] in 1979
2. [[Saturn]] in 1981
3. [[Uranus]] in 1986
4. [[Neptune]] in 1989

It got from one to the next with a [[Gravity assist]] each time.

#mission
`],
  ['Missions', 'Cassini', `
In orbit around [[Saturn]] from 2004 to 2017. It brought the Huygens lander to [[Titan]] and found the jets of [[Enceladus]].

When the fuel ran out it was steered into the planet on purpose, so that it could never crash on a moon where something might live.

#mission
`],
  ['Missions', 'Juno', `
Around [[Jupiter]] since July 2016, in long loops over the poles. It runs on sunlight, further from [[The Sun]] than any solar-powered craft before it.

It also made close passes of [[Ganymede]], [[Europa]] and [[Io]].

#mission
`],
  ['Missions', 'New Horizons', `
Reached [[Pluto]] on 14 July 2015 after more than nine years, with a [[Gravity assist]] from [[Jupiter]] on the way.

On 1 January 2019 it passed Arrokoth, a small double world in the [[Kuiper belt]].

#mission
`],
  ['Missions', 'Apollo 11', `
On 20 July 1969 Neil Armstrong and Buzz Aldrin landed on [[The Moon]], while Michael Collins stayed in orbit. They were outside for about two and a half hours and brought back 21.5 kg of rock and soil.

#mission
`],
  ['Missions', 'Perseverance', `
A rover the size of a car. It landed in Jezero crater on [[Mars]] on 18 February 2021 and collects samples that another mission could bring to [[Earth]].

Its small helicopter Ingenuity was planned for five flights and made 72.

#mission #life
`],
  ['Missions', 'Parker Solar Probe', `
Launched in 2018 to fly through the atmosphere of [[The Sun]] and study the birth of the [[Solar wind]]. In December 2024 it came within 6.1 million km at about 690,000 km per hour, faster than anything made before.

On the way it used [[Venus]] seven times for a [[Gravity assist]], to lose speed and fall closer.

#mission #star
`],

  ['Small bodies', 'Asteroid belt', `
Between [[Mars]] and [[Jupiter]]. There are more than a million pieces larger than one kilometre, but together they weigh much less than [[The Moon]]. [[Ceres]] alone makes up about a third.

#small
`],
  ['Small bodies', 'Ceres', `
The largest object in the [[Asteroid belt]], 940 km across, and a dwarf planet like [[Pluto]]. The spacecraft Dawn found bright spots of salt, left behind by water from below.

#small/dwarf #water
`],
  ['Small bodies', 'Pluto', `
A planet until 2006, a dwarf planet since then. [[New Horizons]] showed mountains of water ice and a bright plain of frozen nitrogen in the shape of a heart.

The best-known member of the [[Kuiper belt]].

#small/dwarf
`],
  ['Small bodies', 'Kuiper belt', `
A wide ring of icy bodies beyond [[Neptune]]. [[Pluto]] is in it, and [[Triton]] probably came from it.

#small
`],
  ['Small bodies', 'Halley’s Comet', `
Returns about every 76 years. It was last near [[The Sun]] in 1986 and will be back in 2061. Dust from its tail falls on [[Earth]] as shooting stars every May and October.

#small
`],

  ['Ideas', 'Ocean worlds', `
Places with a sea under the ice, far from the warmth of [[The Sun]]:

- [[Europa]]: the best studied
- [[Enceladus]]: sends samples into space by itself
- [[Ganymede]]: ice, then water, then ice again
- [[Titan]]: below a landscape of its own

What would life there live on? On the ocean floor of [[Earth]] there are creatures that never see light.

#water #life #question
`],
  ['Ideas', 'Rings', `
All four giants have them, not only [[Saturn]]. Those of [[Jupiter]], [[Uranus]] and [[Neptune]] are thin and dark.

The rings of Saturn are nearly all water ice. They are hundreds of thousands of kilometres wide, and in most places only about ten metres thick.

#physics #question
`],
  ['Ideas', 'Gravity assist', `
Fly close behind a moving planet and it pulls you along. The planet slows down by a distance nobody can measure, and the spacecraft gains kilometres per second.

[[Voyager 2]] did it three times in a row, with [[Jupiter]], [[Saturn]] and [[Uranus]].

#physics
`],
  ['Ideas', 'Packing list for stargazing', `
- [x] Red torch, so your eyes stay used to the dark
- [x] Binoculars
- [ ] Blanket
- [ ] Thermos

Nothing links here yet. On the Star Map you can hide stars like this one.
`],
];
