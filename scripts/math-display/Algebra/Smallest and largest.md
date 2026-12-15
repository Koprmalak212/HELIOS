---
family: stepwise
domain: all numbers
range: depends on what is in it
symmetry: neither
---
`min` and `max` follow the lowest or the highest of their values, and change over where those cross.

$$
\max(a, b) = \frac{a + b + \lvert a - b \rvert}{2} \qquad \min(a, b) = \frac{a + b - \lvert a - b \rvert}{2}
$$

```graph
title: The higher and the lower of two waves
y = max(sin(x), cos(x))
y = min(sin(x), cos(x)) - 2
x from -2pi to 2pi
```

Use both to keep a value between two limits:

graph: y = min(max(x, -1), 2), x from -4 to 4

The formulas above use the [[Absolute value]], and the waves are [[Sine and cosine]].

#graph #equation
