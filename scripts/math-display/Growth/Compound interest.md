Interest on interest. With 5% a year, 1,000 becomes:

$$
K_n = 1000 \cdot 1.05^n
$$

| Year | Simple | Compound |
| --- | --- | --- |
| 0 | 1000 | 1000 |
| 10 | 1500 | 1628.89 |
| 20 | 2000 | 2653.30 |
| 30 | 2500 | 4321.94 |
| 40 | 3000 | 7039.99 |

This chart reads its numbers from the table above, so a change in the table changes the chart:

```chart
type: line
title: 1,000 at 5% a year
data: table
```

How long until it doubles? Use the [[Logarithm]]:

$$
n = \frac{\ln 2}{\ln 1.05} \approx 14.2 \text{ years}
$$

It is [[Exponential growth]], and simple interest is a [[Straight line]].

#chart #equation
