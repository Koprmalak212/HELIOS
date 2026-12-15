---
family: exponential
domain: all numbers
range: between 0 and 1
symmetry: neither
---
Growth with a limit. It starts as [[Exponential growth]], and slows down when the room runs out.

$$
f(x) = \frac{L}{1 + e^{-k(x - x_0)}}
$$

$L$ is the limit, $k$ how steep it is, and $x_0$ the middle.

```graph
title: From slow to fast
y = 1/(1 + e^(-x/2))
y = 1/(1 + e^(-x))
y = 1/(1 + e^(-3x))
x from -8 to 8
y from -0.1 to 1.1
```

Very steep, it looks like the jump in [[Steps and signs]]. It is also half of $\tanh$ in disguise, see [[Hyperbolic functions]]:

$$
\frac{1}{1 + e^{-x}} = \frac{1}{2} + \frac{1}{2}\tanh\frac{x}{2}
$$

#graph #equation
