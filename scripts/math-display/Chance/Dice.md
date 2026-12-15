Throw two dice and add them up. There are 36 ways in which they can fall, and six of those make 7.

```chart
type: bar
title: Ways to throw each sum
Sum, Ways
2, 1
3, 2
4, 3
5, 4
6, 5
7, 6
8, 5
9, 4
10, 3
11, 2
12, 1
```

$$
P(7) = \frac{6}{36} = \frac{1}{6}
$$

The chance of exactly $k$ sixes in $n$ throws:

$$
P(k) = \binom{n}{k} \left(\frac{1}{6}\right)^k \left(\frac{5}{6}\right)^{n-k}
$$

> [!question]- At least one six in four throws?
> It is easier to ask for none: $\left(\frac{5}{6}\right)^4 \approx 0.48$. So the answer is $1 - 0.48 = 0.52$, a little more than half.

With more dice the triangle becomes a [[Bell curve]]. The sign $\binom{n}{k}$ is in [[Fractions and powers]].

#chart #equation
