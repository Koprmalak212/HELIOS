---
family: exponential
domain: all numbers
range: y > 0
symmetry: even
---
Heights of people, errors in measurements, the sum of many dice: they all come close to this shape.

$$
f(x) = \frac{1}{\sigma\sqrt{2\pi}}\, e^{-\frac{1}{2}\left(\frac{x - \mu}{\sigma}\right)^2}
$$

$\mu$ is the middle and $\sigma$ how wide it is. See [[Mean and spread]].

```graph
title: From wide to narrow
y = exp(-x^2/8)/(2 sqrt(2pi))
y = exp(-x^2/2)/sqrt(2pi)
y = 2 exp(-2x^2)/sqrt(2pi)
x from -5 to 5
y from 0 to 0.9
```

```chart
type: bar
title: How much of it is near the middle (%)
Distance, Inside
1σ, 68.3
2σ, 95.4
3σ, 99.7
```

The area under each of these curves is exactly 1. The last line of [[Integral]] says why. With two [[Dice]] you already see the shape coming.

#graph #equation #chart
