---
family: trigonometric
domain: all numbers
range: about from -1 to 1
symmetry: odd
---
Every sound is a sum of pure tones. Even a wave with corners can be built out of smooth ones:

$$
\frac{4}{\pi} \sum_{k=0}^{\infty} \frac{\sin\big((2k+1)x\big)}{2k+1} = \frac{4}{\pi}\left(\sin x + \frac{\sin 3x}{3} + \frac{\sin 5x}{5} + \dots\right)
$$

```graph
title: A square out of waves
y = sign(sin(x))
y = 4/pi sin(x)
y = 4/pi (sin(x) + sin(3x)/3)
y = 4/pi (sin(x) + sin(3x)/3 + sin(5x)/5 + sin(7x)/7)
x from 0 to 4pi
y from -1.6 to 1.6
```

How strong each tone in it is:

```chart
type: bar
title: The tones in a square wave
Tone, Strength
1, 1.273
2, 0
3, 0.424
4, 0
5, 0.255
6, 0
7, 0.182
```

Next to a jump the sum always shoots about 9% of the jump too far, however many waves you add. That is the Gibbs phenomenon.

The waves are [[Sine and cosine]], the square comes from [[Steps and signs]], and [[Taylor series]] does the same with powers.

#graph #equation #chart
