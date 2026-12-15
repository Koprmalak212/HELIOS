---
family: stepwise
domain: all numbers
range: whole numbers
symmetry: neither
---
These functions jump. `floor` goes down to a whole number, `ceil` goes up, `round` takes the nearest one, and `sign` only says on which side of zero you are.

$$
\lfloor 2.7 \rfloor = 2 \qquad \lceil 2.2 \rceil = 3 \qquad \operatorname{sign}(-5) = -1
$$

```graph
title: Down and up to a whole number
y = floor(x)
y = ceil(x)
x from -4 to 4
```

```graph
title: The nearest whole number and the sign
y = round(x)
y = sign(x)
x from -4 to 4
```

What is left after `floor` goes up and starts again, like the teeth of a saw:

graph: y = x - floor(x), x from -3 to 3

A jump like this can also be built out of smooth waves, see [[Fourier series]]. For a step without a jump there is the [[Logistic curve]].

#graph #equation
