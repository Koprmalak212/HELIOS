Write a reaction inside `\ce{…}` and the numbers go where they belong.

$$
\ce{CH4 + 2O2 -> CO2 + 2H2O}
$$

$$
\ce{6CO2 + 6H2O ->[light] C6H12O6 + 6O2}
$$

| You type | It becomes |
| --- | --- |
| `\ce{H2SO4}` | $\ce{H2SO4}$ |
| `\ce{SO4^2-}` | $\ce{SO4^2-}$ |
| `\ce{CO2 + H2O <=> H2CO3}` | $\ce{CO2 + H2O <=> H2CO3}$ |
| `\ce{^{238}_{92}U}` | $\ce{^{238}_{92}U}$ |

## Acid or not

$$
\mathrm{pH} = -\log_{10}[\ce{H+}]
$$

Water has $[\ce{H+}] = 10^{-7}$, so its pH is 7. One step lower is ten times as acid, because of the [[Logarithm]].

## Half-life

Carbon-14 loses half of its atoms every 5,730 years. What is left tells how old a piece of wood is:

```graph
title: Percentage of carbon-14 left after x years
y = 100 * 0.5^(x/5730)
x from 0 to 30000
y from 0 to 105
```

That is [[Exponential growth]], going down. Numbers with a unit are in [[Units]].

#chemistry #equation #graph
